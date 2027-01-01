import './fx.js';
import './extras.js';
import { h, toast, downloadText, openDialog, isDirty } from './dom.js';
import { store, repo, refresh, onChange } from './store.js';
import { home, collection } from './views.js';
import { openFilm, flushNotes, hasPendingNotes } from './film.js';
import { openAdd } from './add.js';
import { journal, analytics, archive, settings, addStarterFilms, restorePanel } from './insights.js';

const main = document.getElementById('main');
const addBtn = document.getElementById('addBtn');
const actions = { open: openFilm, add: () => openAdd(openFilm) };
const routes = { home: () => home(actions), collection: () => collection(actions), favorites: () => collection(actions, true),
  journal: () => journal(actions), analytics, archive: () => archive(actions), settings };
const route = () => Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : 'home';

let ready = false;
function render() {
  if (!ready || location.hash === '#main') return;
  const current = route(), y = scrollY;
  document.querySelectorAll('header a[href^="#"]').forEach(a => {
    if (a.hash === `#${current}` && !a.classList.contains('brand')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  main.replaceChildren(routes[current]());
  scrollTo(0, y); // keep the reader's place when data changes
}

async function firstRun() {
  const panel = restorePanel();
  const dialog = openDialog(h('div', { class: 'dlg' }, h('h2', {}, 'Welcome to NOIR'),
    h('p', {}, 'No saved library was found at this address. If you used the earlier NOIR, restore its backup first so your own notes and status come back exactly.'),
    h('div', { class: 'panel' }, h('h3', {}, 'Restore my backup'), panel),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn gold', 'data-action': 'starter', onclick: async () => { await addStarterFilms(); dialog.close(); } }, 'Start with the 25 starter films'),
      h('button', { type: 'button', class: 'btn', 'data-action': 'empty', onclick: () => dialog.close() }, 'Start empty'))), { label: 'Welcome' });
  const stop = () => { if (store.films.length && dialog.open) dialog.close(); };
  onChange(stop);
}

function startupFailed(errors) {
  let legacy = null;
  try { legacy = localStorage.getItem('noir_cinematic_archive_v1'); } catch { /* storage blocked */ }
  main.replaceChildren(h('div', { class: 'empty' }, h('h1', {}, 'NOIR could not open your library'),
    h('p', {}, 'Nothing was deleted or overwritten.'), h('p', { class: 'pre small' }, errors.join('\n')),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn gold', onclick: () => location.reload() }, 'Try again'),
      legacy && h('button', { type: 'button', class: 'btn', onclick: () => downloadText('noir-old-data-raw.json', legacy) }, 'Download my old data'))));
}

async function start() {
  const result = await repo.initialize();
  if (!result.success) return startupFailed(result.errors);
  await refresh();
  ready = true;
  addBtn.disabled = false;
  addBtn.addEventListener('click', actions.add);
  onChange(render);
  addEventListener('hashchange', () => { render(); if (location.hash !== '#main') scrollTo(0, 0); });
  addEventListener('noir:render', render);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushNotes(); });
  addEventListener('pagehide', flushNotes);
  addEventListener('beforeunload', e => { // reload, tab close, leaving the address
    if (isDirty(document) || hasPendingNotes()) { e.preventDefault(); e.returnValue = ''; }
  });
  render();
  if (result.migrationInfo?.migrated) toast(`${result.migrationInfo.migrated} films carried over from the earlier NOIR. The old data was left in place.`);
  if (!store.films.length) firstRun();
}

start().catch(error => startupFailed([error.message]));

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('NOIR offline setup unavailable', error));
}
