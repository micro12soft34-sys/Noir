/** Home, Collection and Favorites. */
import { h } from './dom.js';
import { store } from './store.js';
import { poster, films, split } from './components.js';

export const filters = { q: '', status: 'all', genre: '', year: '', country: '', rating: '', group: '', layout: 'grid' };
export function showOnly(patch) {
  Object.assign(filters, { q: '', status: 'all', genre: '', year: '', country: '', rating: '', group: '' }, patch);
  location.hash = 'collection';
}

let featuredId = null;
function pickFeatured() {
  const current = store.films.find(f => f.id === featuredId);
  if (current) return current;
  const unwatched = store.films.filter(f => f.status !== 'watched');
  let pool = unwatched.length ? unwatched : store.films;
  let last = null;
  try { last = localStorage.getItem('noir_ui_last_featured'); } catch { /* UI preference only */ }
  if (pool.length > 1) pool = pool.filter(f => f.id !== last);
  const pick = pool[Math.floor(Math.random() * pool.length)];
  featuredId = pick?.id ?? null;
  try { if (featuredId) localStorage.setItem('noir_ui_last_featured', featuredId); } catch { /* ignore */ }
  return pick;
}

export function statTiles(extra = []) {
  const list = store.films;
  const watched = list.filter(f => f.status === 'watched').length;
  const tiles = [['Films', list.length, {}], ['Watched', watched, { status: 'watched' }],
    ['Remaining', list.length - watched, { status: 'watchlist' }],
    ['Favorites', list.filter(f => f.isFavorite).length, { status: 'favorites' }], ...extra];
  const pct = list.length ? Math.round(watched / list.length * 100) : 0;
  const fill = h('i'); fill.style.width = `${pct}%`;
  return h('div', {},
    h('div', { class: 'stats' }, tiles.map(([label, n, f]) =>
      h('button', { type: 'button', class: 'stat', 'data-stat': label, onclick: () => showOnly(f) }, h('strong', {}, String(n)), h('span', {}, label)))),
    h('div', { class: 'bar', role: 'progressbar', 'aria-label': 'Collection watched', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill),
    h('p', { class: 'small muted' }, `${pct}% of your collection watched`));
}

export function home({ open, add }) {
  if (!store.films.length) return h('div', { class: 'empty' }, h('h1', {}, 'Your screen is dark'),
    h('p', {}, 'Add your first film, or restore a backup.'),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn gold', onclick: add }, 'Add a film'), h('a', { class: 'btn', href: '#settings' }, 'Restore a backup')));
  const f = pickFeatured();
  const recentNotes = store.films.filter(x => x.journal.notes.trim() || x.journal.entries.length)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3);
  return h('div', {},
    h('div', { class: 'hero' }, poster(f),
      h('div', {},
        h('p', { class: 'eyebrow' }, f.status === 'watched' ? 'From your archive' : 'Tonight’s screening'),
        h('h1', { dir: 'auto' }, f.title),
        h('p', { class: 'muted' }, [f.releaseYear, f.director, f.runtimeMinutes && `${f.runtimeMinutes} min`].filter(Boolean).join(' · ')),
        f.overview && h('p', { dir: 'auto' }, f.overview.length > 260 ? `${f.overview.slice(0, 260)}…` : f.overview),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn gold', onclick: () => open(f.id) }, 'Open film'),
          h('button', { type: 'button', class: 'btn', onclick: () => { featuredId = null; dispatchEvent(new Event('noir:render')); } }, 'Show another')))),
    statTiles(),
    h('section', {}, h('div', { class: 'row spread' }, h('h2', {}, 'Recently added'), h('a', { href: '#collection' }, 'Explore the collection')),
      films(store.films.slice(0, 6), open, 'grid strip')),
    h('section', {}, h('div', { class: 'row spread' }, h('h2', {}, 'From your journal'), h('a', { href: '#journal' }, 'Open journal')),
      recentNotes.length ? h('div', { class: 'cards' }, recentNotes.map(x => {
        const e = x.journal.entries.at(-1);
        return h('div', { class: 'entry' }, h('h3', { dir: 'auto' }, x.title),
          h('p', { dir: 'auto', class: 'pre' }, String(x.journal.notes || e?.impact || e?.letter || e?.scene || 'A saved memory').slice(0, 160)),
          h('button', { type: 'button', class: 'btn', onclick: () => open(x.id, 'journal') }, 'Read'));
      })) : h('p', { class: 'empty' }, 'Nothing written yet.')));
}

const STATUS = { all: 'All films', watchlist: 'Watchlist', watched: 'Watched', favorites: 'Favorites', rated: 'My rated films' };
function matches(f) {
  const q = filters.q.trim().toLocaleLowerCase();
  return (!q || [f.title, f.originalTitle, f.director, ...f.cast].some(v => v?.toLocaleLowerCase().includes(q)))
    && (filters.status === 'all' || (filters.status === 'favorites' ? f.isFavorite : filters.status === 'rated' ? f.userRating != null : f.status === filters.status))
    && (!filters.genre || f.genres.includes(filters.genre))
    && (!filters.year || String(f.releaseYear) === filters.year)
    && (!filters.country || split(f.country).includes(filters.country))
    && (!filters.rating || (f.userRating != null && (filters.rating.startsWith('=')
      ? f.userRating === Number(filters.rating.slice(1)) : f.userRating >= Number(filters.rating))));
}

export function collection({ open }, onlyFavorites = false) {
  const base = onlyFavorites ? store.films.filter(f => f.isFavorite) : store.films;
  const values = pick => [...new Set(base.flatMap(pick))].filter(v => v != null && v !== '').map(String).sort();
  const options = { genre: values(f => f.genres), year: values(f => [f.releaseYear]).reverse(), country: values(f => split(f.country)) };
  for (const key of Object.keys(options)) if (filters[key] && !options[key].includes(filters[key])) filters[key] = '';
  const results = h('div');
  const draw = () => {
    const list = base.filter(f => onlyFavorites
      ? (!filters.q || f.title.toLocaleLowerCase().includes(filters.q.toLocaleLowerCase())) : matches(f));
    const layout = filters.layout;
    const count = h('p', { class: 'small muted', 'data-count': list.length }, `${list.length} film${list.length === 1 ? '' : 's'}`);
    let body;
    if (filters.group && !onlyFavorites && list.length) {
      const groups = new Map();
      for (const f of list) {
        const keys = filters.group === 'genre' ? f.genres : filters.group === 'country' ? split(f.country) : f.releaseYear ? [String(f.releaseYear)] : [];
        for (const key of keys.length ? keys : ['Not specified']) groups.set(key, [...(groups.get(key) || []), f]);
      }
      body = [...groups].sort((a, b) => (a[0] === 'Not specified') - (b[0] === 'Not specified') || a[0].localeCompare(b[0]))
        .map(([name, group]) => h('section', {}, h('h2', {}, name), films(group, open, layout)));
    } else body = films(list, open, layout, onlyFavorites ? 'Mark a film as a favorite and it will appear here.' : 'No films match these filters.');
    results.replaceChildren(count, ...[body].flat());
  };
  const select = (key, label, entries) => h('select', { 'aria-label': label, 'data-filter': key, value: filters[key], onchange: e => { filters[key] = e.target.value; draw(); } },
    entries.map(([v, t]) => h('option', { value: v }, t)));
  const layoutBtn = (value, text) => h('button', { type: 'button', class: `btn${filters.layout === value ? ' on' : ''}`, 'aria-pressed': String(filters.layout === value),
    onclick: () => { filters.layout = value; dispatchEvent(new Event('noir:render')); } }, text);
  const dynamic = (key, all) => options[key].length ? select(key, all, [['', all], ...options[key].map(v => [v, v])]) : null;
  draw();
  return h('div', {},
    h('div', { class: 'row spread' }, h('h1', {}, onlyFavorites ? 'Favorites' : 'Collection'), h('div', { class: 'row' }, layoutBtn('grid', 'Poster grid'), layoutBtn('list', 'Detailed list'))),
    h('div', { class: 'filters' },
      h('input', { type: 'search', 'aria-label': 'Search', placeholder: 'Search title, director, cast…', value: filters.q, oninput: e => { filters.q = e.target.value; draw(); } }),
      !onlyFavorites && [select('status', 'Status', Object.entries(STATUS)), dynamic('genre', 'Any genre'), dynamic('year', 'Any year'), dynamic('country', 'Any country'),
        base.some(f => f.userRating != null) && select('rating', 'Minimum rating', [['', 'Any rating'], ...(filters.rating.startsWith('=') ? [[filters.rating, `Exactly ${filters.rating.slice(1)}★`]] : []), ...[5, 4, 3, 2, 1].map(n => [String(n), `${n}★ and up`])]),
        (options.genre.length || options.year.length || options.country.length) && select('group', 'Group by', [['', 'No grouping'], ...['genre', 'year', 'country'].filter(k => options[k].length).map(k => [k, `By ${k === 'year' ? 'release year' : k}`])])]),
    results);
}
