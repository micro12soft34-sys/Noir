/** Manual entry plus the optional Smart Add lookup. */
import { h, toast, openDialog, track } from './dom.js';
import { store, create } from './store.js';
import { movieMetadata } from '../services/movieMetadata.js';
import { split } from './components.js';

const FIELDS = [['title', 'Title'], ['originalTitle', 'Original title'], ['releaseYear', 'Release year'], ['runtimeMinutes', 'Runtime (minutes)'], ['director', 'Director'], ['country', 'Country'], ['cast', 'Cast (comma separated)'], ['genres', 'Genres (comma separated)'], ['watchUrl', 'Direct watch URL (FaselHD / EgyDead — optional)']];
const NUMBERS = { releaseYear: [1888, 2100], runtimeMinutes: [0, 1000] };

export function filmForm(film = {}) {
  const inputs = FIELDS.map(([name, label]) => {
    const range = NUMBERS[name];
    const value = Array.isArray(film[name]) ? film[name].join(', ') : film[name] ?? '';
    return h('label', { class: 'field' }, label, h('input', { name, dir: name === 'watchUrl' ? 'ltr' : 'auto', value, required: name === 'title', ...(name === 'watchUrl' ? { type: 'url', placeholder: 'https://...' } : {}), ...(range ? { type: 'number', min: range[0], max: range[1], step: 1 } : {}) }));
  });
  return h('form', {}, h('div', { class: 'cols' }, inputs),
    h('label', { class: 'field' }, 'Synopsis', h('textarea', { name: 'overview', dir: 'auto', value: film.overview || '' })));
}

export function readForm(form) {
  const v = Object.fromEntries(new FormData(form));
  const text = key => v[key].trim() || null;
  const number = key => v[key] === '' ? null : Number(v[key]);
  return { title: v.title.trim(), originalTitle: text('originalTitle'), releaseYear: number('releaseYear'), runtimeMinutes: number('runtimeMinutes'),
    director: text('director'), country: text('country'), cast: split(v.cast), genres: split(v.genres), watchUrl: /^https?:\/\//i.test((v.watchUrl || '').trim()) ? v.watchUrl.trim() : null, overview: v.overview.trim() };
}

/**
 * Field-by-field merge: provider values only fill empty fields, and each
 * attribution is kept only for content that was actually taken.
 */
export function mergeMetadata(current, movie, previousSource, currentPoster) {
  const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length);
  const fields = { ...current };
  for (const [name] of [...FIELDS.filter(([n]) => n !== 'watchUrl'), ['overview']]) if (empty(fields[name]) && !empty(movie[name])) fields[name] = movie[name];
  const before = previousSource && typeof previousSource === 'object' ? previousSource : {};
  const incoming = movie.metadataSource || {};
  const tookPoster = !currentPoster && movie.posterUrl && incoming.posterAttribution;
  const tookSynopsis = !current.overview && movie.overview && incoming.synopsisAttribution;
  return {
    fields,
    posterUrl: tookPoster ? movie.posterUrl : currentPoster || null,
    metadataSource: { ...incoming,
      posterAttribution: tookPoster ? incoming.posterAttribution : before.posterAttribution || null,
      synopsisAttribution: tookSynopsis ? incoming.synopsisAttribution : before.synopsisAttribution || null }
  };
}

const MESSAGES = { offline: 'You are offline.', timeout: 'The lookup took too long.', rate_limited: 'The provider asked us to slow down.' };
const explain = result => `${MESSAGES[result.status] || result.message || 'The lookup failed.'} Manual entry still works.`;

export function searchPanel(initial, onDetails) {
  const input = h('input', { type: 'search', 'aria-label': 'Film title to look up', placeholder: 'Film title', value: initial || '', dir: 'auto' });
  const out = h('div', { 'aria-live': 'polite' });
  const say = text => out.replaceChildren(h('p', { class: 'muted' }, text));
  let request = 0;
  async function search() {
    const mine = ++request;
    say('Searching…');
    try {
      const found = await movieMetadata.searchMovies(input.value);
      if (mine !== request) return;
      if (!found.ok) return say(explain(found));
      if (!found.results.length) return say('No match found. Enter the details yourself.');
      out.replaceChildren(...found.results.map(r => h('button', { type: 'button', class: 'result', onclick: () => choose(r) },
        h('span', {}, h('strong', { dir: 'auto' }, r.title), ' ', h('span', { class: 'muted' }, r.overview)), h('span', {}, r.releaseYear ?? '—'))));
    } catch { if (mine === request) say(explain({})); }
  }
  async function choose(result) {
    const mine = ++request;
    say('Fetching details…');
    try {
      const details = await movieMetadata.getMovieDetails(result.externalId);
      if (mine !== request) return;
      if (!details.ok) return say(explain(details));
      say(details.movie.posterUrl ? 'Details loaded.' : 'Details loaded. No freely licensed poster is available.');
      onDetails(details.movie);
    } catch { if (mine === request) say(explain({})); }
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  return h('div', { class: 'panel' }, h('p', { class: 'eyebrow' }, 'Smart Add — optional, needs internet'),
    h('p', { class: 'small muted' }, 'Only the title you type is sent to Wikidata, Wikipedia and Wikimedia Commons.'),
    h('div', { class: 'row' }, input, h('button', { type: 'button', class: 'btn', 'data-action': 'search', onclick: search }, 'Search')), out);
}

export function openAdd(onAdded) {
  let extra = {}, confirmedDuplicate = '';
  const form = filmForm();
  const watched = h('input', { type: 'checkbox', name: 'watchedNow' });
  const warning = h('p', { role: 'alert' });
  const lookup = searchPanel('', movie => {
    const merged = mergeMetadata(readForm(form), movie, extra.metadataSource, extra.posterUrl);
    extra = { posterUrl: merged.posterUrl, metadataSource: merged.metadataSource };
    for (const [name, value] of Object.entries(merged.fields)) form.elements[name].value = Array.isArray(value) ? value.join(', ') : value ?? '';
  });
  form.append(h('label', { class: 'chip' }, watched, 'Already watched'), warning,
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn gold' }, 'Add to collection'), h('button', { type: 'button', class: 'btn', onclick: () => dialog.askClose() }, 'Cancel')));
  let saving = false;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (saving) return;
    const data = readForm(form);
    if (!data.title) { warning.textContent = 'A title is required.'; return; }
    const key = `${data.title.toLocaleLowerCase()}|${data.releaseYear}`;
    if (confirmedDuplicate !== key && store.films.some(f => `${f.title.toLocaleLowerCase()}|${f.releaseYear}` === key)) {
      confirmedDuplicate = key;
      warning.textContent = 'This title and year are already in your collection. Press “Add to collection” again to keep both.';
      return;
    }
    saving = true;
    try {
      const id = await create({ ...data, ...extra, status: watched.checked ? 'watched' : 'watchlist' });
      dialog.done();
      toast(`Added “${data.title}”`);
      onAdded?.(id);
    } catch (error) { saving = false; toast(`Not saved: ${error.message}`, { error: true }); }
  });
  track(form);
  const dialog = openDialog(h('div', { class: 'dlg' }, h('h2', {}, 'Add a film'), lookup, form),
    { label: 'Add a film', unsaved: () => lookup.querySelector('input').value.trim() !== '' });
}