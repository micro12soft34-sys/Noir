import './ambient.js';
import { tmdb, hasTmdb } from '../services/tmdb.js';
import { h, link, toast } from './dom.js';
import { TMDB_KEY } from './components.js';
import { store, update, onChange } from './store.js';
import { searchMovies, getMovieDetails } from '../services/movieMetadata.js';

const norm = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const wait = ms => new Promise(r => setTimeout(r, ms));
const tried = new Set();
let busy = false;

/* Fill missing details only; nothing you typed is replaced. */
async function enrich() {
  if (busy) return;
  busy = true;
  for (const film of [...store.films]) {
    if (tried.has(film.id) || (hasTmdb() ? String(film.metadataSource?.externalId).startsWith('tmdb:') : film.metadataSource?.externalId || (film.overview && film.director && film.cast.length))) continue;
    tried.add(film.id);
    try {
      const found = await searchMovies(film.title);
      const hit = found.results?.find(m => norm(m.title) === norm(film.title) && (!film.releaseYear || m.releaseYear === film.releaseYear));
      if (!hit) continue;
      const { movie } = await getMovieDetails(hit.externalId);
      if (!movie) continue;
      await update(film.id, f => {
        const patch = { metadataSource: { ...movie.metadataSource, posterAttribution: f.metadataSource?.posterAttribution || null } };
        for (const k of ['originalTitle', 'releaseYear', 'overview', 'director', 'cast', 'genres', 'country', 'runtimeMinutes'])
          // auto-filled details are upgraded to TMDB; typed ones stay
          if (!f[k] || f[k].length === 0 || (hasTmdb() && f.metadataSource?.externalId && !['releaseYear', 'originalTitle'].includes(k) && movie[k]?.length !== 0 && movie[k])) patch[k] = movie[k];
        return patch;
      });
      await wait(1200);
    } catch (e) { console.warn('NOIR details lookup', film.title, e); }
  }
  busy = false;
}
const first = setInterval(() => { if (store.films.length) { clearInterval(first); enrich(); } }, 500);
onChange(() => enrich());

/* Critic scores (from Wikidata) and links to the big rating sites */
const scores = new Map();
const api = async params => (await fetch('https://www.wikidata.org/w/api.php?' + new URLSearchParams({ ...params, format: 'json', origin: '*' }))).json();
async function lookupScores(id) {
  const claims = (await api({ action: 'wbgetentities', ids: id, props: 'claims' })).entities[id].claims;
  const rows = (claims.P444 || []).map(c => ({ score: c.mainsnak.datavalue?.value, by: c.qualifiers?.P447?.[0]?.datavalue?.value.id })).filter(r => r.score && r.by);
  const names = rows.length ? (await api({ action: 'wbgetentities', ids: [...new Set(rows.map(r => r.by))].join('|'), props: 'labels', languages: 'en' })).entities : {};
  return { rows: rows.map(r => `${names[r.by]?.labels?.en?.value || 'Critics'}: ${r.score}`), imdb: claims.P345?.[0]?.mainsnak.datavalue?.value };
}
async function showScores(head) {
  const dlg = head.closest('.dlg');
  const title = dlg.querySelector('h2')?.textContent;
  const id = store.films.find(f => f.title === title)?.metadataSource?.externalId;
  const box = dlg.querySelector('.scores');
  const q = encodeURIComponent(title);
  let data = { rows: [] };
  if (/^Q\d+$/.test(id)) {
    try { if (!scores.has(id)) scores.set(id, await lookupScores(id)); data = scores.get(id); } catch { /* offline */ }
  }
  if (String(id).startsWith('tmdb:')) {
    try {
      const m = await tmdb(`movie/${id.slice(5)}`);
      data = { rows: m.vote_count ? [`TMDB: ${m.vote_average.toFixed(1)}/10`] : [], imdb: m.imdb_id };
    } catch { /* offline */ }
  }
  let imdbScore = null;
  try {
    const key = localStorage.getItem('noir-omdb-key');
    if (key) {
      const film = store.films.find(f => f.title === title);
      const query = data.imdb ? { i: data.imdb } : { t: title, ...(film?.releaseYear && { y: film.releaseYear }) };
      const res = await (await fetch('https://www.omdbapi.com/?' + new URLSearchParams({ apikey: key, ...query }), { referrerPolicy: 'no-referrer' })).json();
      if (res.imdbRating && res.imdbRating !== 'N/A') { imdbScore = res.imdbRating; data.imdb = res.imdbID; }
    }
  } catch { /* offline */ }
  box.append(...[...new Set(data.rows)].slice(0, 4).map(t => h('span', { class: 'chip' }, t)),
    h('span', { class: 'chip' }, link(data.imdb ? `https://www.imdb.com/title/${data.imdb}/` : `https://www.imdb.com/find/?q=${q}`, imdbScore ? `IMDb ${imdbScore}/10` : 'IMDb rating ↗')),
    h('span', { class: 'chip' }, link(`https://www.rottentomatoes.com/search?search=${q}`, 'Rotten Tomatoes ↗')));
}
new MutationObserver(() => document.querySelectorAll('.film-head:not([data-fx])').forEach(head => {
  head.dataset.fx = '1';
  showScores(head);
})).observe(document.body, { childList: true, subtree: true });

/* Tap the poster inside the film page to see it full size */
addEventListener('click', e => {
  const img = e.target.closest('.film-head .poster')?.querySelector('img');
  if (!img) return;
  const full = img.src.includes('image.tmdb.org') ? img.src.replace('/w780/', '/original/') : img.src.includes('/thumb/') ? img.src.replace('/thumb/', '/').replace(/\/[^/]+$/, '') : img.src;
  const big = h('img', { src: full, alt: 'Poster', referrerpolicy: 'no-referrer' });
  big.addEventListener('error', () => { big.src = img.src; }, { once: true });
  const view = h('dialog', { class: 'lightbox', onclick: () => view.close(), onclose: () => view.remove() }, big);
  document.body.append(view);
  view.showModal();
});

/* 3D tilt that follows the finger or mouse */
let tilted = null;
const reset = () => { if (tilted) tilted.style.transform = ''; tilted = null; };
const tilt = e => {
  const p = e.target.closest?.('.card:not(.list .card) .poster, .hero .poster');
  if (p !== tilted) reset();
  if (!p || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = p.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
  p.style.transform = `perspective(700px) rotateY(${x * 14}deg) rotateX(${-y * 14}deg) scale(1.04)`;
  tilted = p;
};
addEventListener('pointermove', tilt);
addEventListener('pointerdown', tilt);
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, reset);

/* Entrance animation when a page is opened */
const enter = () => {
  const main = document.getElementById('main');
  main.classList.add('enter');
  setTimeout(() => main.classList.remove('enter'), 1200);
};
addEventListener('hashchange', enter);
enter();

/* TMDB key box on the Backup page. The key stays on this device only. */
function keyPanel() {
  const main = document.getElementById('main');
  if (location.hash !== '#settings' || !main.firstElementChild || main.querySelector('#tmdb')) return;
  let saved = '';
  try { saved = localStorage.getItem(TMDB_KEY) || ''; } catch {}
  const input = h('input', { type: 'password', placeholder: 'API Key', autocomplete: 'off', 'aria-label': 'TMDB API key' });
  input.value = saved;
  const save = () => {
    try {
      const key = input.value.trim();
      if (key) localStorage.setItem(TMDB_KEY, key); else localStorage.removeItem(TMDB_KEY);
      location.reload();
    } catch { toast('This browser blocked saving the key.', { error: true }); }
  };
  const omdb = h('input', { type: 'password', placeholder: 'OMDb API key (IMDb ratings)', autocomplete: 'off', 'aria-label': 'OMDb API key' });
  try { omdb.value = localStorage.getItem('noir-omdb-key') || ''; } catch {}
  omdb.addEventListener('change', () => {
    try { localStorage.setItem('noir-omdb-key', omdb.value.trim()); toast('IMDb key saved.'); } catch { toast('This browser blocked saving the key.', { error: true }); }
  });
  main.append(h('div', { class: 'panel' }, h('h3', {}, 'IMDb ratings'), omdb,
    h('p', { class: 'small muted' }, 'Get a free key at ', link('https://www.omdbapi.com/apikey.aspx', 'omdbapi.com'))));
  main.append(h('div', { class: 'panel', id: 'tmdb' }, h('h3', {}, 'TMDB posters'), input,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn gold', onclick: save }, 'Save key')),
    h('p', { class: 'small muted' }, 'This product uses the TMDB API but is not endorsed or certified by TMDB. ', link('https://www.themoviedb.org', 'themoviedb.org'))));
}
new MutationObserver(keyPanel).observe(document.getElementById('main'), { childList: true });
keyPanel();

/* The top bar lifts like a curtain on the way down and drops on the way up */
const bar = document.querySelector('.top');
let lastY = 0;
addEventListener('scroll', () => {
  const y = scrollY;
  if (Math.abs(y - lastY) < 6) return;
  bar.classList.toggle('up', y > lastY && y > 80);
  lastY = y;
}, { passive: true });
bar.addEventListener('focusin', () => bar.classList.remove('up'));
