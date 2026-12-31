/** My Journal, Analytics, Archive and Backup screens. */
import { h, toast, confirmDialog, downloadText } from './dom.js';
import { store, repo, refresh, settled, create } from './store.js';
import { poster, stars, split } from './components.js';
import { statTiles, showOnly } from './views.js';
import { when, flushNotes } from './film.js';
import { starterRecords } from './starter.js';

const pref = {
  get: key => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(key, value); } catch { /* UI preference only */ } }
};

function memories() {
  return store.films.flatMap(film => [
    ...(film.journal.notes.trim() ? [{ film, kind: 'Notes', date: film.updatedAt, text: film.journal.notes, tab: 'journal' }] : []),
    ...film.journal.entries.map(e => ({ film, kind: e.parentId ? 'Later reflection' : 'Memory', date: e.date || e.createdAt, text: e.impact || e.letter || e.scene || e.text || e.mood || '', tab: 'journal' }))
  ]).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

let journalView = 'cards';
export function journal({ open }) {
  const items = memories();
  const item = (m, gallery) => h('div', { class: 'entry' },
    gallery && poster(m.film),
    h('p', { class: 'eyebrow' }, `${m.kind} · ${when(m.date)}`),
    h('h3', { dir: 'auto' }, m.film.title),
    !gallery && h('p', { class: 'pre', dir: 'auto' }, String(m.text).slice(0, 400)),
    h('button', { type: 'button', class: 'btn', onclick: () => open(m.film.id, m.tab) }, 'Open'));
  const gallery = [...new Map(items.map(m => [m.film.id, m])).values()];
  return h('div', {}, h('h1', {}, 'My Journal'),
    h('div', { class: 'row' }, [['cards', 'Memory cards'], ['timeline', 'Timeline'], ['gallery', 'Cinematic gallery']].map(([key, label]) =>
      h('button', { type: 'button', class: `btn${journalView === key ? ' on' : ''}`, 'aria-pressed': String(journalView === key), onclick: () => { journalView = key; dispatchEvent(new Event('noir:render')); } }, label))),
    h('section', {}, !items.length ? h('p', { class: 'empty' }, 'Open any film and write in “My Journal”.')
      : journalView === 'timeline' ? items.map(m => item(m))
      : h('div', { class: 'cards' }, journalView === 'gallery' ? gallery.map(m => item(m, true)) : items.map(m => item(m)))));
}

function tally(values) {
  const map = new Map();
  for (const v of values) map.set(v, (map.get(v) || 0) + 1);
  return [...map].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}
function chart(title, rows, onPick, note) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return h('div', { class: 'panel' }, h('h3', {}, title), !rows.length ? h('p', { class: 'muted' }, `Not available yet — ${note}`) : rows.map(([label, n]) => {
    const fill = h('i'); fill.style.width = `${n / max * 100}%`;
    return h(onPick ? 'button' : 'div', { class: `meter${onPick ? '' : ' static'}`, ...(onPick ? { type: 'button', onclick: () => onPick(label) } : {}) },
      h('span', { dir: 'auto' }, String(label)), h('span', { class: 'bar' }, fill), h('span', {}, String(n)));
  }));
}

export function analytics() {
  const films = store.films;
  const rated = films.filter(f => f.userRating != null);
  const average = rated.length ? (rated.reduce((n, f) => n + f.userRating, 0) / rated.length).toFixed(1) : null;
  const search = q => showOnly({ q });
  const months = tally(films.flatMap(f => f.watchSessions.filter(s => s.date).map(s => String(s.date).slice(0, 7)))).sort((a, b) => a[0].localeCompare(b[0]));
  return h('div', {}, h('h1', {}, 'Analytics'),
    statTiles([['Rated', rated.length, { status: 'rated' }]]),
    h('p', {}, average ? `Average rating: ${average} / 5 across ${rated.length} rated film(s).` : 'Average rating: not available until you rate a film.'),
    h('div', { class: 'cols' },
      chart('Genres', tally(films.flatMap(f => f.genres)), genre => showOnly({ genre }), 'add genres to your films.'),
      chart('Decades', tally(films.filter(f => f.releaseYear).map(f => `${Math.floor(f.releaseYear / 10) * 10}s`)), null, 'add release years.'),
      chart('Release years', tally(films.filter(f => f.releaseYear).map(f => String(f.releaseYear))), year => showOnly({ year }), 'add release years.'),
      chart('Countries', tally(films.flatMap(f => split(f.country))), country => showOnly({ country }), 'add countries.'),
      chart('My ratings', tally(rated.map(f => f.userRating)).sort((a, b) => b[0] - a[0]).map(([r, n]) => [`★ ${r}`, n]), label => showOnly({ status: 'rated', rating: `=${label.slice(2)}` }), 'rate a film.'),
      chart('Viewings by month', months, null, 'log a viewing with a date.'),
      chart('Directors', tally(films.flatMap(f => split(f.director))).slice(0, 8), search, 'add directors.'),
      chart('Actors', tally(films.flatMap(f => f.cast)).slice(0, 8), search, 'add cast members.')));
}

export function archive({ open }) {
  const events = [
    ...store.films.flatMap(film => film.watchSessions.map(s => ({ film, date: s.date || s.createdAt, kind: 'Viewing', text: [stars(s.rating), s.reflection].filter(Boolean).join(' — '), tab: 'archive' }))),
    ...memories(),
    ...store.films.map(film => ({ film, date: film.createdAt, kind: 'Added to the collection', text: '', tab: 'overview' }))
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return h('div', {}, h('h1', {}, 'Archive'), h('p', { class: 'muted' }, 'Viewings, memories and additions, newest first.'),
    events.length ? events.map(e => h('button', { type: 'button', class: 'result', onclick: () => open(e.film.id, e.tab) },
      h('span', {}, h('span', { class: 'eyebrow' }, `${e.kind} · ${when(e.date)} `), h('strong', { dir: 'auto' }, e.film.title), ' ', h('span', { class: 'muted', dir: 'auto' }, String(e.text).slice(0, 120))), h('span', {}, '›')))
      : h('p', { class: 'empty' }, 'Your history starts with your first film.'));
}

export async function exportBackup() {
  try {
    await flushNotes(); await settled();
    const backup = await repo.exportBackup();
    downloadText(`noir-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2));
    pref.set('noir_ui_last_backup', new Date().toISOString());
    toast(`Backup of ${backup.films.length} films created. Check your downloads.`);
    dispatchEvent(new Event('noir:render'));
  } catch (error) { toast(error.message, { error: true }); }
}

export async function addStarterFilms() {
  const have = new Set(store.films.flatMap(f => [f.id, `${f.title.toLocaleLowerCase()}|${f.releaseYear}`]));
  const missing = starterRecords().filter(f => !have.has(f.id) && !have.has(`${f.title.toLocaleLowerCase()}|${f.releaseYear}`));
  try {
    // One atomic, validated write through the repository; duplicates are skipped.
    const result = await repo.importBackup({ formatVersion: '1.0.0', films: missing }, { duplicateStrategy: 'skip' });
    if (!result.success) throw new Error(result.errors.join('; '));
    await refresh();
    toast(missing.length ? `${result.imported} starter films added` : 'All starter films are already here');
  } catch (error) { toast(error.message, { error: true }); }
}

export function restorePanel() {
  const out = h('div', { 'aria-live': 'polite' });
  const strategy = h('select', {},
    h('option', { value: 'merge' }, 'Merge both (keeps all notes and memories)'),
    h('option', { value: 'skip' }, 'Keep my current version (add only new films)'),
    h('option', { value: 'replace' }, 'Replace matching films with the backup version'),
    h('option', { value: 'keep_both' }, 'Keep both as separate films'));
  const file = h('input', { type: 'file', accept: '.json,application/json', 'data-action': 'import' });
  async function preview() {
    const chosen = file.files[0];
    if (!chosen) return;
    out.replaceChildren(h('p', {}, 'Checking the file…'));
    let data, plan;
    try {
      if (chosen.size > 20e6) throw new Error('The file is larger than 20 MB.');
      data = JSON.parse(await chosen.text());
      await flushNotes(); await settled();
      plan = await repo.importBackup(data, { duplicateStrategy: strategy.value, dryRun: true });
      if (!plan.success) throw new Error(plan.errors.slice(0, 5).join('\n'));
    } catch (error) {
      return out.replaceChildren(h('p', { class: 'pre', role: 'alert' }, `This file was not imported. Your library is unchanged.\n${error.message}`));
    }
    const matching = plan.duplicates.exact + plan.duplicates.potential;
    out.replaceChildren(
      h('p', {}, `The backup holds ${data.films.length} film(s); ${matching} match films you already have. ${plan.wouldImport} record(s) will be added or changed.`),
      h('button', { type: 'button', class: 'btn gold', 'data-action': 'apply-import', onclick: async () => {
        const risky = strategy.value === 'replace' && matching;
        if (risky && !await confirmDialog(`Replace ${matching} film(s) with the backup version? Newer notes on them will be lost. Export a backup first if unsure.`, 'Replace', true)) return;
        const result = await repo.importBackup(data, { duplicateStrategy: strategy.value });
        if (!result.success) return toast(`Import failed: ${result.errors.join('; ')}`, { error: true });
        await refresh();
        out.replaceChildren(h('p', {}, 'Backup applied.'));
        file.value = '';
        toast(`Restore complete: ${result.imported} film(s) added or changed.`);
      } }, 'Apply import'));
  }
  file.addEventListener('change', preview);
  strategy.addEventListener('change', preview);
  return h('div', {},
    h('label', { class: 'field' }, 'If a film already exists', strategy),
    h('label', { class: 'field' }, 'Backup file (.json)', file), out);
}

export function settings() {
  const last = pref.get('noir_ui_last_backup');
  const storage = h('p', { class: 'small muted' });
  navigator.storage?.persisted?.().then(yes => {
    storage.textContent = yes ? 'The browser has agreed to keep this library.' : 'The browser may clear this library if the device runs low on space.';
  });
  return h('div', {}, h('h1', {}, 'Backup & settings'),
    h('div', { class: 'panel' }, h('h2', {}, 'Export'),
      h('p', {}, 'Your library lives only in this browser. Clearing browser data or losing the device removes it, so keep backups somewhere safe and private.'),
      h('p', { class: 'muted' }, last ? `Last export started from this browser: ${when(last)}` : 'No backup exported from this browser yet.'),
      h('button', { type: 'button', class: 'btn gold', 'data-action': 'export', onclick: exportBackup }, 'Export backup')),
    h('div', { class: 'panel' }, h('h2', {}, 'Restore'), h('p', {}, 'Accepts NOIR backups, including ones from the original prototype.'), restorePanel()),
    h('div', { class: 'panel' }, h('h2', {}, 'Storage'), storage,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const ok = await navigator.storage?.persist?.();
          toast(ok ? 'Storage protection granted' : 'The browser did not grant protection. Keep backups.');
          dispatchEvent(new Event('noir:render'));
        } }, 'Ask to protect storage'),
        h('button', { type: 'button', class: 'btn', onclick: addStarterFilms }, 'Add missing starter films'))));
}
