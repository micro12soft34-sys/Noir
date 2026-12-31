import { hasTmdb, tmdbSearch, tmdbDetails } from './tmdb.js';
/**
 * NOIR — Optional Movie Metadata Service (reviewed and repaired)
 *
 * Providers:
 * - Wikidata Action API: structured metadata (CC0 dataset; source link retained).
 * - Wikipedia REST summary: optional synopsis (CC BY-SA 4.0 attribution retained).
 * - Wikimedia Commons: poster only after per-file licensing metadata is retrieved
 *   and the license is recognized as CC0, Public Domain, CC BY, or CC BY-SA.
 *
 * Apple/iTunes artwork and metadata have deliberately been removed. The prior
 * implementation treated Apple storefront artwork as generally reusable, which
 * was not established for this personal archive use case.
 *
 * No API keys, accounts, billing, persistence, or transmission of personal data.
 * The service returns partial metadata only and never writes to NOIR storage.
 */

const WIKIDATA_ENDPOINT = "https://www.wikidata.org/w/api.php";
const WIKIDATA_ENTITY_BASE = "https://www.wikidata.org/wiki/";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const COMMONS_FILE_BASE = "https://commons.wikimedia.org/wiki/File:";
const WIKIPEDIA_REST_BASE = "https://{lang}.wikipedia.org/api/rest_v1/page/summary/";
const CC_BY_SA_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

const DEFAULT_LANGUAGE = "en";
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 15;
const MAX_CAST = 12;
const MAX_GENRES = 6;
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 30000;
const SESSION_CACHE_TTL_MS = 10 * 60 * 1000;
const SESSION_CACHE_MAX_ENTRIES = 50;
const MAX_QUERY_LENGTH = 160;

const QID_PATTERN = /^Q\d+$/;
const FILM_CLASS_QIDS = new Set([
  "Q11424", "Q24869", "Q202866", "Q24862", "Q93204", "Q506240", "Q29168811", "Q229390",
]);
const PROPS = {
  instanceOf: "P31", originalTitle: "P1476", publicationDate: "P577", director: "P57",
  cast: "P161", genre: "P136", country: "P495", duration: "P2047", filmPoster: "P3383",
};
const UNIT_TO_MINUTES = { Q7727: 1, Q11574: 1 / 60, Q25235: 60 };
const sessionCache = new Map();

function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}
function readCache(key) {
  const entry = sessionCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) { sessionCache.delete(key); return null; }
  // Refresh insertion order for simple LRU eviction.
  sessionCache.delete(key);
  sessionCache.set(key, entry);
  return clone(entry.value);
}
function writeCache(key, value) {
  if (sessionCache.has(key)) sessionCache.delete(key);
  while (sessionCache.size >= SESSION_CACHE_MAX_ENTRIES) {
    sessionCache.delete(sessionCache.keys().next().value);
  }
  sessionCache.set(key, { expiresAt: Date.now() + SESSION_CACHE_TTL_MS, value: clone(value) });
}
function sanitizeLanguage(value) {
  if (typeof value !== "string") return DEFAULT_LANGUAGE;
  const language = value.trim().toLowerCase();
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(language) ? language : DEFAULT_LANGUAGE;
}
function sanitizeLimit(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(MAX_LIMIT, Math.round(n))) : DEFAULT_LIMIT;
}
function sanitizeTimeout(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1000, Math.min(MAX_TIMEOUT_MS, Math.round(n))) : DEFAULT_TIMEOUT_MS;
}
function normalizeTitleKey(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function isBrowserOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
function createTimeoutSignal(externalSignal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);
  const abort = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) abort();
  else externalSignal?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    cleanup() { clearTimeout(timer); externalSignal?.removeEventListener("abort", abort); },
  };
}
async function fetchJson(url, options = {}) {
  const fetchImpl = options.fetchImpl || (typeof fetch === "function" ? fetch : null);
  if (!fetchImpl) { const e = new Error("Fetch API unavailable"); e.noirStatus = "unavailable"; throw e; }
  if (options.signal?.aborted) {
    const aborted = new Error("Request aborted by caller");
    aborted.name = "AbortError";
    aborted.noirStatus = "aborted";
    throw aborted;
  }
  const timeout = createTimeoutSignal(options.signal, sanitizeTimeout(options.timeoutMs));
  try {
    const response = await fetchImpl(url, { method: "GET", signal: timeout.signal });
    if (response.status === 429) {
      const e = new Error("Metadata provider rate limit reached.");
      e.noirStatus = "rate_limited";
      e.retryAfter = response.headers?.get?.("Retry-After") || null;
      throw e;
    }
    if (!response.ok) { const e = new Error(`Provider returned HTTP ${response.status}`); e.noirStatus = "http_error"; throw e; }
    return await response.json();
  } catch (caught) {
    const error = caught instanceof Error ? caught : new Error(String(caught));
    if (options.signal?.aborted) error.noirStatus = "aborted";
    else if (error?.name === "AbortError" || error?.name === "TimeoutError") error.noirStatus = "timeout";
    else if (!error.noirStatus) error.noirStatus = "network_error";
    throw error;
  } finally { timeout.cleanup(); }
}
function apiUrl(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams({ format: "json", origin: "*", ...params }).toString();
  return url.toString();
}
function fetchWikidata(params, options) { return fetchJson(apiUrl(WIKIDATA_ENDPOINT, params), options); }
function getLabel(entity, language) {
  const labels = entity?.labels;
  return labels?.[language]?.value || labels?.[language.split("-")[0]]?.value || labels?.en?.value || null;
}
function getClaimValues(entity, propertyId) {
  const claims = entity?.claims?.[propertyId];
  if (!Array.isArray(claims)) return [];
  return claims
    .filter((claim) => claim?.rank !== "deprecated" && claim?.mainsnak?.snaktype === "value")
    .sort((a, b) => (a.rank === "preferred" ? 0 : 1) - (b.rank === "preferred" ? 0 : 1))
    .map((claim) => claim?.mainsnak?.datavalue?.value)
    .filter((value) => value !== undefined && value !== null);
}
function getEntityIds(entity, propertyId) {
  return getClaimValues(entity, propertyId)
    .filter((value) => value?.["entity-type"] === "item" && QID_PATTERN.test(value.id || ""))
    .map((value) => value.id);
}
function isFilmEntity(entity) { return getEntityIds(entity, PROPS.instanceOf).some((id) => FILM_CLASS_QIDS.has(id)); }
function extractOriginalTitle(entity) {
  const value = getClaimValues(entity, PROPS.originalTitle).find((v) => typeof v?.text === "string" && v.text.trim());
  return value?.text?.trim() || null;
}
function extractReleaseYear(entity) {
  const years = getClaimValues(entity, PROPS.publicationDate).map((v) => {
    const match = typeof v?.time === "string" ? v.time.match(/^\+?(\d{4})-/) : null;
    return match ? Number(match[1]) : null;
  }).filter((year) => Number.isInteger(year) && year >= 1870 && year <= 2100);
  return years.length ? Math.min(...years) : null;
}
function extractRuntimeMinutes(entity) {
  for (const value of getClaimValues(entity, PROPS.duration)) {
    const amount = Number(value?.amount);
    const unit = typeof value?.unit === "string" ? value.unit.split("/").pop() : "";
    const factor = UNIT_TO_MINUTES[unit];
    if (Number.isFinite(amount) && amount > 0 && factor) {
      const minutes = Math.round(amount * factor);
      if (minutes > 0 && minutes <= 2000) return minutes;
    }
  }
  return null;
}
function extractCommonsFilename(entity) {
  const value = getClaimValues(entity, PROPS.filmPoster).find((v) => typeof v === "string" && v.trim());
  return value?.trim() || null;
}
function uniqueStrings(values, max = Infinity) {
  const seen = new Set(); const out = [];
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) continue;
    const text = value.trim(); const key = text.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(text);
    if (out.length >= max) break;
  }
  return out;
}
function parseExternalId(raw) {
  const value = String(raw || "").trim();
  if (QID_PATTERN.test(value)) return { wikidataId: value, legacyItunesId: null };
  // Accept older composite IDs for backward compatibility, but never call Apple.
  const parts = value.split("+");
  let wikidataId = null; let legacyItunesId = null;
  for (const part of parts) {
    if (/^wd:Q\d+$/.test(part)) {
      if (wikidataId) return null;
      wikidataId = part.slice(3);
    } else if (/^itunes:\d+$/.test(part)) {
      if (legacyItunesId) return null;
      legacyItunesId = part.slice(7);
    } else return null;
  }
  return wikidataId ? { wikidataId, legacyItunesId } : null;
}
async function resolveLabels(ids, language, options) {
  const unique = [...new Set(ids.filter((id) => QID_PATTERN.test(id)))];
  const result = new Map();
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const data = await fetchWikidata({
      action: "wbgetentities", ids: chunk.join("|"), props: "labels",
      languages: language === "en" ? "en" : `${language}|en`,
    }, options);
    for (const id of chunk) {
      const label = getLabel(data?.entities?.[id], language);
      if (label) result.set(id, label);
    }
  }
  return result;
}
async function searchWikidata(query, language, limit, options) {
  const search = await fetchWikidata({
    action: "wbsearchentities", search: query, language, uselang: language,
    type: "item", limit: "50",
  }, options);
  const raw = Array.isArray(search?.search) ? search.search : [];
  const ids = raw.map((item) => item?.id).filter((id) => QID_PATTERN.test(id || ""));
  if (!ids.length) return [];
  const data = await fetchWikidata({
    action: "wbgetentities", ids: ids.join("|"), props: "labels|descriptions|claims",
    languages: language === "en" ? "en" : `${language}|en`,
  }, options);
  const out = [];
  for (const item of raw) {
    const entity = data?.entities?.[item.id];
    if (!entity || entity.missing !== undefined || !isFilmEntity(entity)) continue;
    const title = getLabel(entity, language) || item.label || null;
    if (!title) continue;
    out.push({
      externalId: entity.id, title, originalTitle: extractOriginalTitle(entity),
      releaseYear: extractReleaseYear(entity),
      overview: entity.descriptions?.[language]?.value || entity.descriptions?.en?.value || "",
      posterUrl: null, metadataSource: {
        provider: "wikidata", url: `${WIKIDATA_ENTITY_BASE}${entity.id}`,
        attributions: [{ source: "Wikidata", url: `${WIKIDATA_ENTITY_BASE}${entity.id}`, license: "CC0 1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" }],
      },
    });
  }
  return out;
}
async function fetchWikidataDetails(id, language, options) {
  const data = await fetchWikidata({
    action: "wbgetentities", ids: id, props: "labels|descriptions|claims|sitelinks",
    languages: language === "en" ? "en" : `${language}|en`,
  }, options);
  const entity = data?.entities?.[id];
  if (!entity || entity.missing !== undefined) return null;
  const title = getLabel(entity, language);
  if (!title) return null;
  const directorIds = getEntityIds(entity, PROPS.director).slice(0, 3);
  const castIds = getEntityIds(entity, PROPS.cast).slice(0, MAX_CAST);
  const genreIds = getEntityIds(entity, PROPS.genre).slice(0, MAX_GENRES);
  const countryIds = getEntityIds(entity, PROPS.country).slice(0, 3);
  // Label enrichment is optional: preserve the core film record if the labels
  // endpoint is temporarily unavailable, and leave unresolved names empty.
  let labels = new Map();
  try {
    labels = await resolveLabels([...directorIds, ...castIds, ...genreIds, ...countryIds], language, options);
  } catch {
    // Do not turn a partial metadata response into a total failure.
  }
  const sitelinks = entity.sitelinks || {};
  const wikiKey = `${language.split("-")[0]}wiki`;
  const wiki = sitelinks[wikiKey] || sitelinks.enwiki || null;
  return {
    wikidataId: id, title, originalTitle: extractOriginalTitle(entity),
    releaseYear: extractReleaseYear(entity),
    overview: entity.descriptions?.[language]?.value || entity.descriptions?.en?.value || "",
    director: uniqueStrings(directorIds.map((qid) => labels.get(qid)), 3).join(", ") || null,
    cast: uniqueStrings(castIds.map((qid) => labels.get(qid)), MAX_CAST),
    genres: uniqueStrings(genreIds.map((qid) => labels.get(qid)), MAX_GENRES),
    country: uniqueStrings(countryIds.map((qid) => labels.get(qid)), 3).join(", ") || null,
    runtimeMinutes: extractRuntimeMinutes(entity),
    commonsFilename: extractCommonsFilename(entity),
    wikiSite: wiki ? { lang: wikiKey === "enwiki" ? "en" : language.split("-")[0], title: wiki.title } : null,
  };
}
function classifyFreeLicense(name) {
  if (typeof name !== "string") return null;
  const value = name.trim();
  if (/^CC0(?:\s|$)/i.test(value)) {
    return { label: value, kind: "cc0", url: "https://creativecommons.org/publicdomain/zero/1.0/", requiresCredit: false };
  }
  if (/^(?:Public domain(?:\s|$)|PD(?:\s|$))/i.test(value)) {
    return { label: value, kind: "public-domain", url: null, requiresCredit: false };
  }
  const match = value.match(/^CC BY(-SA)?\s+(1\.0|2\.0|2\.5|3\.0|4\.0)(?:\s|$)/i);
  if (!match) return null;
  const shareAlike = Boolean(match[1]);
  const version = match[2];
  const slug = shareAlike ? "by-sa" : "by";
  return {
    label: value,
    kind: shareAlike ? "cc-by-sa" : "cc-by",
    url: `https://creativecommons.org/licenses/${slug}/${version}/`,
    requiresCredit: true,
  };
}
function stripHtml(value) {
  return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim() : "";
}
async function fetchCommonsPoster(filename, options) {
  if (!filename) return null;
  const data = await fetchJson(apiUrl(COMMONS_API, {
    action: "query", titles: `File:${filename}`, prop: "imageinfo", iiprop: "url|extmetadata",
    iiextmetadatafilter: "LicenseShortName|UsageTerms|Artist|Credit|LicenseUrl|AttributionRequired|Restrictions",
    iiextmetadatalanguage: "en", iiurlwidth: "600", formatversion: "2",
  }), options);
  const page = data?.query?.pages?.[0];
  const info = page?.imageinfo?.[0];
  const meta = info?.extmetadata || {};
  const license = stripHtml(meta.LicenseShortName?.value || meta.UsageTerms?.value || "");
  const licenseInfo = classifyFreeLicense(license);
  // Use canonical license URLs derived from the recognized license identifier;
  // never trust an arbitrary URL supplied in file-page metadata as the license link.
  const licenseUrl = licenseInfo?.url || null;
  const filePageUrl = page?.title ? `${COMMONS_FILE_BASE}${encodeURIComponent(page.title.replace(/^File:/, "").replace(/ /g, "_"))}` : null;
  if (!info || !licenseInfo || typeof (info.thumburl || info.url) !== "string") return null;
  const imageUrl = info.thumburl || info.url;
  if (!/^https:\/\//i.test(imageUrl)) return null;
  const author = stripHtml(meta.Artist?.value || meta.Credit?.value || "");
  const attributionRequired = licenseInfo.requiresCredit || String(meta.AttributionRequired?.value || "").toLowerCase() === "true";
  const restrictions = stripHtml(meta.Restrictions?.value || "");
  // Do not publish an image when Commons reports additional restrictions, or
  // when attribution is required but no usable creator/credit is available.
  if (restrictions && !/^none$/i.test(restrictions)) return null;
  if (attributionRequired && !author) return null;
  return {
    url: imageUrl,
    attribution: {
      source: "Wikimedia Commons", title: page.title?.replace(/^File:/, "") || filename,
      author: author || null, url: filePageUrl, license: licenseInfo.label, licenseUrl,
      creditLine: author ? `${author}, Wikimedia Commons (${licenseInfo.label})` : `Wikimedia Commons (${licenseInfo.label})`,
      attributionRequired,
    },
  };
}
async function fetchWikipediaSummary(site, options) {
  if (!site?.title) return null;
  const lang = sanitizeLanguage(site.lang).split("-")[0];
  const title = encodeURIComponent(site.title.replace(/ /g, "_"));
  const url = WIKIPEDIA_REST_BASE.replace("{lang}", lang) + title;
  const data = await fetchJson(url, options);
  if (!data || data.type === "disambiguation" || typeof data.extract !== "string" || !data.extract.trim()) return null;
  return {
    extract: data.extract.trim(),
    url: data.content_urls?.desktop?.page || `https://${lang}.wikipedia.org/wiki/${title}`,
    title: data.title || site.title,
    attribution: {
      source: "Wikipedia", title: data.title || site.title,
      url: data.content_urls?.desktop?.page || `https://${lang}.wikipedia.org/wiki/${title}`,
      license: "CC BY-SA 4.0", licenseUrl: CC_BY_SA_URL,
      creditLine: `Wikipedia contributors, ${data.title || site.title} (CC BY-SA 4.0).`,
    },
  };
}
function rankCandidate(candidate, queryKey) {
  const key = normalizeTitleKey(candidate.title); let score = 0;
  if (key === queryKey) score += 100;
  else if (key.startsWith(queryKey)) score += 60;
  else if (key.includes(queryKey)) score += 30;
  if (candidate.releaseYear != null) score += 10;
  if (candidate.overview.length > 50) score += 10;
  return score;
}
function makeFailure(status, message, provider = "wikidata") {
  return { ok: false, status, provider, message, results: [] };
}
function statusForError(error) {
  if (error?.noirStatus === "rate_limited") return "rate_limited";
  if (error?.noirStatus === "timeout") return "timeout";
  if (error?.noirStatus === "aborted") return "aborted";
  if (error?.noirStatus === "unavailable") return "unavailable";
  return "error";
}

export async function searchMovies(query, options = {}) {
  if (hasTmdb() && !options.fetchImpl && String(query).trim().length >= 2) return tmdbSearch(String(query));
  if (typeof query !== "string" || query.trim().length < 2 || query.trim().length > MAX_QUERY_LENGTH) {
    return makeFailure("invalid_query", `Enter between 2 and ${MAX_QUERY_LENGTH} characters.`, "wikidata");
  }
  if (isBrowserOffline()) return makeFailure("offline", "Offline: metadata lookup is unavailable. Manual movie entry remains available.");
  const q = query.trim(); const language = sanitizeLanguage(options.language); const limit = sanitizeLimit(options.limit);
  const cacheKey = !options.fetchImpl && !options.signal ? `search:${language}:${limit}:${q.toLocaleLowerCase()}` : null;
  if (cacheKey) { const cached = readCache(cacheKey); if (cached) return cached; }
  try {
    const candidates = await searchWikidata(q, language, limit, options);
    const queryKey = normalizeTitleKey(q);
    const results = candidates.sort((a, b) => rankCandidate(b, queryKey) - rankCandidate(a, queryKey)).slice(0, limit);
    const payload = {
      ok: true, status: results.length ? "ok" : "empty", provider: "wikidata",
      message: results.length ? null : "No matching film entity was found. Add the film manually if needed.", results,
    };
    if (cacheKey) writeCache(cacheKey, payload);
    return payload;
  } catch (error) {
    const status = isBrowserOffline() ? "offline" : statusForError(error);
    return makeFailure(status, status === "rate_limited" ? "Wikidata rate limit reached. Wait before retrying or add the film manually." : "Metadata lookup failed. Manual movie entry remains available.");
  }
}

export async function getMovieDetails(externalId, options = {}) {
  if (String(externalId).startsWith('tmdb:')) return tmdbDetails(externalId);
  const parsed = parseExternalId(externalId);
  if (!parsed) return { ok: false, status: "invalid_id", provider: "wikidata", message: "Expected a Wikidata QID (for example Q134773).", movie: null };
  if (isBrowserOffline()) return { ok: false, status: "offline", provider: "wikidata", message: "Offline: metadata lookup is unavailable. Manual movie entry remains available.", movie: null };
  const language = sanitizeLanguage(options.language);
  const cacheKey = !options.fetchImpl && !options.signal ? `details:${language}:${options.enableWikipedia === false ? 0 : 1}:${parsed.wikidataId}` : null;
  if (cacheKey) { const cached = readCache(cacheKey); if (cached) return cached; }

  let wd;
  try { wd = await fetchWikidataDetails(parsed.wikidataId, language, options); }
  catch (error) {
    const status = statusForError(error);
    return { ok: false, status, provider: "wikidata", message: "Could not retrieve movie details. You can enter them manually.", movie: null };
  }
  if (!wd) return { ok: false, status: "not_found", provider: "wikidata", message: "No Wikidata movie record was found for this ID.", movie: null };

  const tasks = [];
  let wiki = null; let poster = null;
  if (options.enableWikipedia !== false && wd.wikiSite) {
    tasks.push(fetchWikipediaSummary(wd.wikiSite, options).then((value) => { wiki = value; }).catch(() => {}));
  }
  if (wd.commonsFilename) {
    tasks.push(fetchCommonsPoster(wd.commonsFilename, options).then((value) => { poster = value; }).catch(() => {}));
  }
  await Promise.all(tasks);

  const attributions = [{
    source: "Wikidata", title: wd.title, url: `${WIKIDATA_ENTITY_BASE}${wd.wikidataId}`,
    license: "CC0 1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  }];
  if (wiki?.attribution) attributions.push(wiki.attribution);
  if (poster?.attribution) attributions.push(poster.attribution);

  const movie = {
    title: wd.title,
    originalTitle: wd.originalTitle,
    releaseYear: wd.releaseYear,
    overview: wiki?.extract || wd.overview || "",
    posterUrl: poster?.url || null,
    backdropUrl: null,
    director: wd.director,
    cast: wd.cast,
    genres: wd.genres,
    country: wd.country,
    runtimeMinutes: wd.runtimeMinutes,
    metadataSource: {
      provider: ["wikidata", ...(wiki ? ["wikipedia"] : []), ...(poster ? ["wikimedia-commons"] : [])].join("+"),
      externalId: wd.wikidataId,
      url: `${WIKIDATA_ENTITY_BASE}${wd.wikidataId}`,
      fetchedAt: new Date().toISOString(),
      attributions,
      posterAttribution: poster?.attribution || null,
      synopsisAttribution: wiki?.attribution || null,
      // Kept for consumers that expect a simple license summary.
      license: attributions.map((item) => `${item.source}: ${item.license}`).join("; "),
      summaryUrl: wiki?.url || null,
    },
  };
  const payload = { ok: true, status: "ok", provider: movie.metadataSource.provider, message: null, movie };
  if (cacheKey) writeCache(cacheKey, payload);
  return payload;
}

export const movieMetadata = { searchMovies, getMovieDetails };
