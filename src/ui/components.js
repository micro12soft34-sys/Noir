import { h, link, safeUrl } from './dom.js';

const TONES = ['#222C3C', '#263B32', '#512C34', '#57412D', '#2d2a3b', '#3b2f26'];
const tone = text => TONES[[...text].reduce((n, c) => n + c.codePointAt(0), 0) % TONES.length];

export const posterCredit = film => film.metadataSource?.posterAttribution || null;

const KEY = 'noir-poster:';
const norm = t => String(t).replace(/\s*\([^)]*\)$/, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const pending = new Map();
let queue = Promise.resolve(); // one request at a time, to stay within Wikipedia's limits

/** Best film article for this title and year, or null. */
export function pickPoster(pages, film) {
  const year = String(film.releaseYear || '');
  const matches = pages.filter(p => p.thumbnail && norm(p.title) === norm(film.title) && /film|movie/i.test(p.description || ''))
    .sort((a, b) => a.index - b.index);
  const hit = year ? matches.find(p => `${p.title} ${p.description}`.includes(year)) : matches[0];
  return hit?.thumbnail.source || null;
}

async function searchPoster(film) {
  const url = new URL('https://en.wikipedia.org/w/api.php');
  url.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*',
    generator: 'search', gsrsearch: `${film.title} ${film.releaseYear || ''} film`, gsrlimit: '10',
    prop: 'pageimages|description', piprop: 'thumbnail', pithumbsize: '500', pilicense: 'any', pilimit: '10' });
  const res = await fetch(url, { referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(res.status);
  return pickPoster((await res.json()).query?.pages || [], film);
}

function findPoster(film) {
  const id = `${KEY}${film.title}|${film.releaseYear || ''}`;
  try { const saved = localStorage.getItem(id); if (saved) return Promise.resolve(saved); } catch {}
  if (!pending.has(id)) {
    const job = queue.then(() => searchPoster(film)).then(src => {
      if (src) try { localStorage.setItem(id, src); } catch {}
      return src;
    }).catch(() => { pending.delete(id); return null; }); // offline: try again next time
    queue = job;
    pending.set(id, job);
  }
  return pending.get(id);
}

export const TMDB_KEY = 'noir-tmdb-key';
async function tmdbPoster(film) {
  let key = null;
  try { key = localStorage.getItem(TMDB_KEY); } catch {}
  if (!key) return null;
  const id = `noir-tmdb:${film.title}|${film.releaseYear || ''}`;
  try { const saved = localStorage.getItem(id); if (saved) return saved; } catch {}
  const token = key.startsWith('eyJ'); // the long "Read Access Token" also works
  const url = new URL('https://api.themoviedb.org/3/search/movie');
  url.search = new URLSearchParams({ query: film.title, ...(film.releaseYear && { year: film.releaseYear }), ...(!token && { api_key: key }) });
  try {
    const res = await fetch(url, { referrerPolicy: 'no-referrer', headers: token ? { Authorization: `Bearer ${key}` } : {} });
    if (!res.ok) return null;
    const hit = (await res.json()).results?.find(m => m.poster_path && [m.title, m.original_title].some(t => norm(t) === norm(film.title)));
    if (!hit) return null;
    const src = `https://image.tmdb.org/t/p/w780${hit.poster_path}`;
    try { localStorage.setItem(id, src); } catch {}
    return src;
  } catch { return null; }
}

/* The poster's signature colour: the strongest family of vivid hues. Faces count for less, so they
   do not decide every frame, and the colour returned is averaged from the poster's own pixels. */
export function accent(data) {
  const bins = Array.from({ length: 24 }, () => [0, 0, 0, 0]); // weight, red, green, blue
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const light = (max * 2 - d) / 510;
    if (d < 30 || light < .12 || light > .9) continue;
    const hue = ((max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) + 6) % 6 * 60;
    const skin = hue > 8 && hue < 42 && d < 140 && light > .3 && light < .8;
    const weight = (d / 255) ** 1.5 * (1 - Math.abs(light - .55)) * (skin ? .25 : 1);
    const bin = bins[Math.floor(hue / 15) % 24];
    bin[0] += weight; bin[1] += r * weight; bin[2] += g * weight; bin[3] += b * weight;
  }
  const families = bins.map((_, i) => [23, 0, 1].reduce((sum, step) => sum.map((v, k) => v + bins[(i + step) % 24][k]), [0, 0, 0, 0]));
  const [w, ...rgb] = families.reduce((a, b) => (b[0] > a[0] ? b : a));
  if (w < data.length / 4 * .003) return '#d9d2c3'; // black-and-white posters stay ivory
  const [r, g, b] = rgb.map(v => v / w);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const hue = ((max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) + 6) % 6 * 60;
  const sat = d / (255 - Math.abs(max + min - 255)), light = (max + min) / 510;
  const clamp = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)) * 100);
  return `hsl(${Math.round(hue)} ${clamp(sat, .4, .9)}% ${clamp(light, .52, .72)}%)`;
}

function tint(box, src) {
  const id = `noir-edge2:${src}`;
  try { const saved = localStorage.getItem(id); if (saved) return box.style.setProperty('--edge', saved); } catch {}
  const probe = new Image();
  probe.crossOrigin = 'anonymous';
  probe.referrerPolicy = 'no-referrer';
  probe.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 40; canvas.height = 60;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(probe, 0, 0, 40, 60);
      const colour = accent(ctx.getImageData(0, 0, 40, 60).data);
      box.style.setProperty('--edge', colour);
      localStorage.setItem(id, colour);
    } catch { /* unreadable image or full storage: keep what is shown */ }
  };
  // a separate address, so a copy cached without cross-origin permission is not reused
  probe.src = src + (src.includes('?') ? '&' : '?') + 'noir-edge=1';
}

/** TMDB is used first when a key is saved; then a saved poster; otherwise one is looked up on Wikipedia. */
export function poster(film) {
  const box = h('div', { class: 'poster' },
    h('span', { class: 'art', dir: 'auto', 'aria-hidden': 'true' }, film.title),
    film.status === 'watched' && h('span', { class: 'badge' }, 'Watched'));
  box.style.setProperty('--tone', tone(film.title));
  const show = url => {
    const src = url && safeUrl(url);
    if (!src) return;
    const img = h('img', { src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove()); // offline: fall back to the NOIR placeholder
    box.append(img);
    tint(box, src);
  };
  tmdbPoster(film).then(src => {
    if (src) show(src);
    else if (posterCredit(film) && film.posterUrl) show(film.posterUrl);
    else findPoster(film).then(show);
  });
  return box;
}

/** Large faded picture behind the film page: a TMDB scene when a key is saved, otherwise the poster. */
export function still(film, art) {
  const el = h('div', { class: 'still', 'aria-hidden': 'true' });
  let scene = false;
  const paint = url => { el.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`; };
  const usePoster = img => { if (!scene && img?.tagName === 'IMG') paint(img.src); };
  art.addEventListener('load', e => usePoster(e.target), true);
  tmdbScene(film).then(url => { if (url) { scene = true; paint(url); } else usePoster(art.querySelector('img')); });
  return el;
}

async function tmdbScene(film) {
  const own = film.backdropUrl && safeUrl(film.backdropUrl);
  if (own) return own;
  try {
    const key = localStorage.getItem(TMDB_KEY);
    if (!key) return null;
    const token = key.startsWith('eyJ');
    const url = new URL('https://api.themoviedb.org/3/search/movie');
    url.search = new URLSearchParams({ query: film.title, ...(film.releaseYear && { year: film.releaseYear }), ...(!token && { api_key: key }) });
    const res = await fetch(url, { referrerPolicy: 'no-referrer', headers: token ? { Authorization: `Bearer ${key}` } : {} });
    if (!res.ok) return null;
    const hit = (await res.json()).results?.find(m => m.backdrop_path && [m.title, m.original_title].some(t => norm(t) === norm(film.title)));
    return hit ? `https://image.tmdb.org/t/p/w1280${hit.backdrop_path}` : null;
  } catch { return null; }
}

/* The film's official title lettering (usually the one on the poster), from TMDB. Text stays as the fallback. */
export function titled(tag, film) {
  const el = h(tag, { class: 'film-title', dir: 'auto' }, h('span', {}, film.title));
  tmdbLogo(film).then(src => {
    if (!src) return;
    const img = h('img', { src, alt: '', referrerpolicy: 'no-referrer' });
    img.addEventListener('load', () => el.classList.add('has-logo'));
    img.addEventListener('error', () => img.remove());
    el.append(img);
  });
  return el;
}

async function tmdbLogo(film) {
  try {
    const key = localStorage.getItem(TMDB_KEY);
    if (!key) return null;
    const cache = `noir-logo:${film.title}|${film.releaseYear || ''}`;
    const saved = localStorage.getItem(cache);
    if (saved) return saved;
    const token = key.startsWith('eyJ');
    const get = async (path, params) => {
      const url = new URL(`https://api.themoviedb.org/3/${path}`);
      url.search = new URLSearchParams({ ...params, ...(!token && { api_key: key }) });
      const res = await fetch(url, { referrerPolicy: 'no-referrer', headers: token ? { Authorization: `Bearer ${key}` } : {} });
      return res.ok ? res.json() : {};
    };
    const source = String(film.metadataSource?.externalId || '');
    let id = source.startsWith('tmdb:') ? source.slice(5) : null;
    if (!id) {
      const found = await get('search/movie', { query: film.title, ...(film.releaseYear && { year: film.releaseYear }) });
      id = found.results?.find(m => [m.title, m.original_title].some(t => norm(t) === norm(film.title)))?.id;
    }
    if (!id) return null;
    const logos = ((await get(`movie/${id}/images`, { include_image_language: 'en,ar,null' })).logos || []).filter(l => l.file_path.endsWith('.png'));
    const logo = logos.find(l => l.iso_639_1 === 'en') || logos[0];
    if (!logo) return null;
    const src = `https://image.tmdb.org/t/p/w500${logo.file_path}`;
    localStorage.setItem(cache, src);
    return src;
  } catch { return null; }
}

export function credits(film) {
  const source = film.metadataSource;
  if (!source || typeof source !== 'object') return null;
  const lines = [];
  const p = source.posterAttribution;
  if (p && film.posterUrl) lines.push(h('p', {}, 'Image: ', link(p.url, p.creditLine || p.title || 'Wikimedia Commons'),
    p.license && [' · ', link(p.licenseUrl, p.license)]));
  const s = source.synopsisAttribution;
  if (s && film.overview) lines.push(h('p', {}, 'Synopsis: ', link(s.url, `Wikipedia — ${s.title || film.title}`),
    ' · ', link(s.licenseUrl, s.license || 'CC BY-SA 4.0')));
  if (source.url) lines.push(h('p', {}, 'Film data: ', link(source.url, 'Wikidata'), ' · CC0'));
  return lines.length ? h('div', { class: 'small muted' }, lines) : null;
}

export const stars = rating => rating == null ? 'Unrated' : `★ ${rating} / 5`;

export function card(film, open) {
  return h('button', { type: 'button', class: 'card', 'data-id': film.id, onclick: () => open(film.id) },
    poster(film),
    h('span', {},
      h('span', { class: 'name', dir: 'auto' }, film.title),
      h('span', { class: 'meta' }, [film.releaseYear ?? 'Year unknown', film.status === 'watched' ? 'Watched' : 'Watchlist', film.isFavorite && '♥'].filter(Boolean).join(' · '))),
    h('span', { class: 'meta' }, film.userRating != null && stars(film.userRating)));
}

export const films = (list, open, layout = 'grid', emptyText = 'No films here yet.') =>
  list.length ? h('div', { class: layout }, list.map(f => card(f, open))) : h('p', { class: 'empty' }, emptyText);

export const split = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);
