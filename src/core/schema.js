/** NOIR canonical movie schema. Unknown source fields are retained in _legacy. */
import { generateId, isValidId } from './idGenerator.js';

export const SCHEMA_VERSION = '1.0.0';
const CANONICAL_KEYS = new Set([
  'id','title','originalTitle','releaseYear','overview','posterUrl','backdropUrl','director',
  'cast','genres','country','runtimeMinutes','watchUrl','status','isFavorite','userRating','journal',
  'watchSessions','createdAt','updatedAt','metadataSource','_legacy'
]);

export function createMovieRecord(data = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Movie data must be an object');
  const now = new Date().toISOString();
  const unknown = {};
  for (const [key, value] of Object.entries(data)) if (!CANONICAL_KEYS.has(key)) unknown[key] = value;
  const year = normalizeYear(data.releaseYear ?? data.year);
  const rating = normalizeRating(data.userRating ?? data.rating);
  const journal = data.journal && typeof data.journal === 'object' && !Array.isArray(data.journal) ? data.journal : {};
  return {
    id: typeof data.id === 'string' && data.id ? data.id : generateId('film'),
    title: typeof data.title === 'string' ? data.title.trim() : '',
    originalTitle: nullableString(data.originalTitle),
    releaseYear: year,
    overview: typeof data.overview === 'string' ? data.overview : '',
    posterUrl: nullableString(data.posterUrl),
    backdropUrl: nullableString(data.backdropUrl),
    director: nullableString(data.director),
    cast: stringArray(data.cast),
    genres: stringArray(data.genres),
    country: nullableString(data.country),
    runtimeMinutes: normalizeRuntime(data.runtimeMinutes),
    watchUrl: normalizeUrl(data.watchUrl),
    status: data.status === 'watched' || data.watched === true ? 'watched' : 'watchlist',
    isFavorite: Boolean(data.isFavorite ?? data.favorite),
    userRating: rating,
    journal: {
      ...journal,
      notes: typeof journal.notes === 'string' ? journal.notes : (typeof data.notes === 'string' ? data.notes : ''),
      entries: Array.isArray(journal.entries) ? journal.entries : []
    },
    watchSessions: Array.isArray(data.watchSessions) ? data.watchSessions : [],
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : now,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : now,
    metadataSource: data.metadataSource ?? null,
    _legacy: { ...(data._legacy && typeof data._legacy === 'object' ? data._legacy : {}), ...unknown }
  };
}

export function validateMovieRecord(record) {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { valid: false, errors: ['Record must be an object'] };
  if (typeof record.id !== 'string' || !isValidId(record.id)) errors.push('Missing or invalid id');
  if (typeof record.title !== 'string' || !record.title.trim()) errors.push('Missing or empty title');
  if (record.releaseYear != null && (!Number.isInteger(Number(record.releaseYear)) || Number(record.releaseYear) < 1888 || Number(record.releaseYear) > 2100)) errors.push('Invalid releaseYear');
  if (record.status != null && !['watchlist','watched'].includes(record.status)) errors.push('Invalid status (must be watchlist or watched)');
  if (record.userRating != null && (!Number.isFinite(Number(record.userRating)) || Number(record.userRating) < 0 || Number(record.userRating) > 5)) errors.push('Invalid userRating (must be 0-5 or null)');
  if (record.runtimeMinutes != null && (!Number.isFinite(Number(record.runtimeMinutes)) || Number(record.runtimeMinutes) < 0 || Number(record.runtimeMinutes) > 1000)) errors.push('Invalid runtimeMinutes');
  for (const key of ['cast','genres','watchSessions']) if (record[key] !== undefined && !Array.isArray(record[key])) errors.push(`${key} must be an array`);
  if (record.journal !== undefined) {
    if (!record.journal || typeof record.journal !== 'object' || Array.isArray(record.journal)) errors.push('journal must be an object');
    else {
      if (typeof record.journal.notes !== 'string') errors.push('journal.notes must be a string');
      if (!Array.isArray(record.journal.entries)) errors.push('journal.entries must be an array');
    }
  }
  if (typeof record.isFavorite !== 'boolean') errors.push('isFavorite must be a boolean');
  return { valid: errors.length === 0, errors };
}

function nullableString(value) { return typeof value === 'string' && value.length ? value : null; }
function stringArray(value) { return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []; }
function normalizeYear(value) { if (value == null || value === '') return null; const n = Number(value); return Number.isInteger(n) && n >= 1888 && n <= 2100 ? n : null; }
function normalizeRuntime(value) { if (value == null || value === '') return null; const n = Number(value); return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.floor(n) : null; }
function normalizeUrl(value) { if (typeof value !== 'string') return null; const t = value.trim(); return /^https?:\/\//i.test(t) ? t : null; }
function normalizeRating(value) { if (value == null || value === '') return null; const n = Number(value); return Number.isFinite(n) && n >= 0 && n <= 5 ? Math.round(n * 2) / 2 : null; }
export function cloneMovieRecord(record) { return structuredClone(record); }
export function isDuplicate(a, b) {
  if (!a || !b) return false;
  return String(a.title || '').trim().toLocaleLowerCase() === String(b.title || '').trim().toLocaleLowerCase()
    && (a.releaseYear ?? null) === (b.releaseYear ?? null);
}
export function mergeRecords(primary, secondary) {
  const a = createMovieRecord(secondary); // existing
  const b = createMovieRecord(primary);   // incoming
  const empty = value => value == null || value === '' || (Array.isArray(value) && !value.length);
  const merged = { ...a };
  // Incoming values win only when they actually carry something.
  for (const [key, value] of Object.entries(b)) if (!empty(value)) merged[key] = value;
  merged.status = a.status === 'watched' || b.status === 'watched' ? 'watched' : 'watchlist';
  merged.isFavorite = a.isFavorite || b.isFavorite;
  merged._legacy = { ...a._legacy, ...b._legacy };
  // Keep both texts when they differ; never drop either one.
  const notes = !b.journal.notes || a.journal.notes.includes(b.journal.notes) ? a.journal.notes
    : !a.journal.notes || b.journal.notes.includes(a.journal.notes) ? b.journal.notes
    : `${a.journal.notes}\n\n${b.journal.notes}`;
  merged.journal = { ...a.journal, ...b.journal, notes, entries: unionItems(a.journal.entries, b.journal.entries) };
  merged.watchSessions = unionItems(a.watchSessions, b.watchSessions);
  merged.cast = [...new Set([...a.cast, ...b.cast])];
  merged.genres = [...new Set([...a.genres, ...b.genres])];
  merged.createdAt = a.createdAt < b.createdAt ? a.createdAt : b.createdAt;
  merged.updatedAt = new Date().toISOString();
  return merged;
}

/** Union by id (or by content when there is no id), so re-importing never duplicates. */
function unionItems(existing, incoming) {
  const byKey = new Map();
  for (const item of [...existing, ...incoming]) {
    const key = item?.id ?? JSON.stringify(item);
    const prior = byKey.get(key);
    // Same id with different content: keep both rather than guess which is right.
    if (prior === undefined) byKey.set(key, item);
    else if (JSON.stringify(prior) !== JSON.stringify(item)) byKey.set(`${key}:${JSON.stringify(item)}`, item);
  }
  return [...byKey.values()];
}