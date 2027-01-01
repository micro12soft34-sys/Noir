/** Film dialog: Overview, My Journal, Archive, edit and delete. */
import { h, toast, openDialog, confirmDialog, track, isDirty } from './dom.js';
import { filmById, update, create, remove } from './store.js';
import { poster, credits, stars, still, titled } from './components.js';
import { filmForm, readForm, searchPanel, mergeMetadata } from './add.js';
import { generateId } from '../core/idGenerator.js';

const EMOTIONS = ['Joy', 'Wonder', 'Nostalgia', 'Sadness', 'Tension', 'Hope', 'Fear', 'Peace', 'Anger', 'Love'];
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const when = value => value ? String(value).slice(0, 10) : 'Undated';
const fail = error => toast(`Not saved: ${error.message}`, { error: true });
const ratingSelect = (value, props) => h('select', { ...props, value: value ?? '' },
  h('option', { value: '' }, 'Unrated'), Array.from({ length: 10 }, (_, i) => (10 - i) / 2).map(n => h('option', { value: n }, `★ ${n}`)));
const field = (label, control) => h('label', { class: 'field' }, label, control);

/* Notes autosave: debounced, flushed on close and when the page is hidden. */
const pending = new Map();
export function flushNotes() {
  return Promise.all([...pending.values()].map(job => job.run()));
}
function queueNotes(id, text, status) {
  clearTimeout(pending.get(id)?.timer);
  const job = {
    text,
    async run() {
      clearTimeout(job.timer);
      try {
        await update(id, { journal: { notes: text } });
        if (pending.get(id) === job) { pending.delete(id); status.textContent = 'Saved'; }
      } catch (error) {
        status.textContent = 'Not saved — your text is still here. Copy it before closing.';
        fail(error);
      }
    }
  };
  job.timer = setTimeout(job.run, 500);
  pending.set(id, job);
  status.textContent = 'Saving…';
}

export const hasPendingNotes = () => pending.size > 0;

export function openFilm(id, startTab = 'overview') {
  if (!filmById(id)) return;
  let tab = startTab, mode = 'view';
  const leave = async (root = body) => !isDirty(root) || confirmDialog('Discard what you typed and have not saved?', 'Discard', true);
  const body = h('div', { class: 'dlg' });

  const apply = async (patch, ownForm = false) => {
    if (!ownForm && !await leave()) {
      const rating = body.querySelector('[data-action=rating]'); // keep the form, undo only the select
      if (rating) rating.value = filmById(id).userRating ?? '';
      return;
    }
    try { await update(id, patch); draw(); } catch (error) { fail(error); }
  };

  function draw() {
    const film = filmById(id);
    if (!film) return dialog.done();
    const head = h('div', { class: 'dlg-head' }, h('p', { class: 'eyebrow' }, 'Film profile'),
      h('button', { type: 'button', class: 'btn', 'data-action': 'close', onclick: () => dialog.askClose() }, '✕ Close'));
    if (mode === 'edit') return body.replaceChildren(head, editor(film));
    let art, stage;
    body.replaceChildren(head,
      stage = h('div', { class: 'film-stage' }, titled('h2', film),
        h('div', { class: 'film-head' }, art = poster(film), h('div', { class: 'facts' },
          h('span', {}, String(film.releaseYear ?? 'Year unknown')),
          h('span', {}, film.runtimeMinutes ? `${film.runtimeMinutes} min` : 'Runtime unknown'),
          h('span', {}, film.userRating ? `Rated ${stars(film.userRating)}` : 'Not rated'))),
        h('div', { class: 'scores' }, h('label', { class: 'chip my-rating' }, 'My rating', ratingSelect(film.userRating, { 'data-action': 'rating', onchange: e => apply({ userRating: e.target.value === '' ? null : Number(e.target.value) }) }))),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: `btn ${film.status === 'watched' ? 'on' : 'gold'}`, 'data-action': 'watched', onclick: () => apply(f => ({ status: f.status === 'watched' ? 'watchlist' : 'watched' })) }, film.status === 'watched' ? '✓ Watched — mark unwatched' : 'Mark as watched'),
          h('button', { type: 'button', class: `btn${film.isFavorite ? ' on' : ''}`, 'data-action': 'favorite', 'aria-pressed': String(film.isFavorite), onclick: () => apply(f => ({ isFavorite: !f.isFavorite })) }, film.isFavorite ? '♥ Favorite' : '♡ Add to favorites')),
        still(film, art)),
      h('div', { class: 'tabs', role: 'tablist' }, [['overview', 'Overview'], ['journal', 'My Journal'], ['archive', 'Archive']].map(([key, label]) =>
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === key), 'data-tab': key, onclick: async () => { if (!await leave()) return; await flushNotes(); tab = key; draw(); } }, label))),
      h('div', { role: 'tabpanel' }, tab === 'overview' ? overview(film) : tab === 'journal' ? journal(film) : sessions(film)));
  }

  function overview(film) {
    const rows = [['Original title', film.originalTitle], ['Director', film.director], ['Cast', film.cast.join(', ')], ['Genres', film.genres.join(', ')], ['Country', film.country]];
    return h('div', {},
      h('p', { dir: 'auto', class: 'pre' }, film.overview || h('span', { class: 'muted' }, 'No synopsis yet.')),
      rows.map(([k, v]) => h('p', {}, h('span', { class: 'muted' }, `${k}: `), h('span', { dir: 'auto' }, v || '—'))),
      credits(film),
      h('div', { class: 'row' },
        ...(typeof film.watchUrl === 'string' && /^https?:\/\//i.test(film.watchUrl)
          ? [h('a', { class: 'btn gold', href: film.watchUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Watch Film')]
          : [
              h('a', {
                class: 'btn faselhd',
                href: `https://www.faselhd.cc/?s=${encodeURIComponent(`${film.title} ${film.releaseYear ?? ''}`.trim())}`,
                target: '_blank',
                rel: 'noopener noreferrer'
              }, 'Search on FaselHD'),
              h('a', {
                class: 'btn egydead',
                href: `https://tv12.egydead.live/?s=${encodeURIComponent(`${film.title} ${film.releaseYear ?? ''}`.trim())}`,
                target: '_blank',
                rel: 'noopener noreferrer'
              }, 'Search on EgyDead')
            ]),
        h('button', { type: 'button', class: 'btn edit-film', 'data-action': 'edit', onclick: () => { mode = 'edit'; draw(); } }, 'Edit details'),
        h('button', { type: 'button', class: 'btn danger', 'data-action': 'delete', onclick: () => destroy(film) }, 'Delete film')));
  }

  async function destroy(film) {
    await flushNotes();
    const extra = film.journal.entries.length + film.watchSessions.length;
    if (!await confirmDialog(`Delete “${film.title}”? Its notes, ${extra} journal and viewing record(s) go with it.`, 'Delete', true)) return;
    const copy = filmById(id);
    try {
      await remove(id);
      dialog.done();
      toast('Film deleted', { action: 'Undo', onAction: () => create(copy).catch(fail) });
    } catch (error) { fail(error); }
  }

  function editor(film) {
    let metadata = null;
    const form = filmForm(film);
    const lookup = searchPanel(film.title, result => {
      const merged = mergeMetadata(readForm(form), result, metadata?.metadataSource ?? film.metadataSource, film.posterUrl);
      metadata = { posterUrl: merged.posterUrl, metadataSource: merged.metadataSource };
      for (const [name, value] of Object.entries(merged.fields)) form.elements[name].value = Array.isArray(value) ? value.join(', ') : value ?? '';
      toast('Empty fields filled. Review, then save.');
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await update(id, { ...readForm(form), ...(metadata || {}) });
        mode = 'view'; draw();
      } catch (error) { fail(error); }
    });
    form.append(h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn gold' }, 'Save changes'),
      h('button', { type: 'button', class: 'btn', onclick: async () => { if (await leave()) { mode = 'view'; draw(); } } }, 'Cancel')));
    track(form);
    return h('div', {}, h('h2', {}, 'Edit details'), lookup, form);
  }

  function journal(film) {
    const status = h('span', { class: 'small muted', role: 'status' }, 'Saves automatically');
    const list = h('div');
    const composer = h('div');
    const write = async (existing = null, parent = null) => {
      if (!await leave(composer)) return;
      const form = entryForm(existing, parent);
      composer.replaceChildren(form);
      track(form);
    };
    const entries = film.journal.entries;
    const roots = entries.filter(e => !e?.parentId || !entries.some(x => x.id === e.parentId));
    for (const entry of roots) {
      list.append(entryView(entry, write));
      for (const child of entries.filter(e => e?.parentId && e.parentId === entry.id)) list.append(entryView(child, write));
    }
    return h('div', {},
      field('Personal notes', h('textarea', { id: 'notes', dir: 'auto', placeholder: 'What stayed with you?', value: pending.get(id)?.text ?? film.journal.notes, oninput: e => queueNotes(id, e.target.value, status) })),
      status,
      h('h3', {}, 'Memories'),
      entries.length ? list : h('p', { class: 'muted' }, 'No memories yet. Every prompt is optional.'),
      h('button', { type: 'button', class: 'btn', 'data-action': 'memory', onclick: () => write() }, '+ Add a memory'),
      composer);
  }

  const without = (list, item, replacement) => {
    const i = list.findIndex(x => JSON.stringify(x) === JSON.stringify(item));
    const next = [...list];
    if (i < 0) { if (replacement) next.push(replacement); } else next.splice(i, 1, ...(replacement ? [replacement] : []));
    return next;
  };

  function entryView(entry, write) {
    const parts = [['Where', entry.place], ['With', entry.company], ['Mood', entry.mood], ['The impact', entry.impact], ['The scene that stayed', entry.scene], ['Letter to the film', entry.letter], ['', entry.text]];
    const reflection = Boolean(entry.parentId);
    return h('div', { class: `entry${reflection ? ' reflection' : ''}` },
      h('p', { class: 'eyebrow' }, `${reflection ? 'Later reflection' : 'Memory'} · ${when(entry.date || entry.createdAt)}`),
      parts.filter(([, v]) => v).map(([k, v]) => h('p', { class: 'pre', dir: 'auto' }, k && h('span', { class: 'muted' }, `${k}: `), String(v))),
      Array.isArray(entry.emotions) && entry.emotions.length ? h('div', { class: 'chips' }, entry.emotions.map(x => h('span', { class: 'chip' }, x))) : null,
      h('div', { class: 'row' },
        !reflection && entry.id && h('button', { type: 'button', class: 'btn', 'data-action': 'capsule', onclick: () => write(null, entry.id) }, 'Add later reflection'),
        entry.id && h('button', { type: 'button', class: 'btn', onclick: () => write(entry, entry.parentId) }, 'Edit'),
        entry.id && h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (await confirmDialog('Delete this journal entry?', 'Delete', true)) apply(f => ({ journal: { entries: without(f.journal.entries, entry) } }));
        } }, 'Delete')));
  }

  function entryForm(existing, parentId) {
    const e = existing || {};
    const reflection = Boolean(parentId);
    const text = (name, label) => field(label, h('textarea', { name, dir: 'auto', value: e[name] }));
    const line = (name, label, type = 'text') => field(label, h('input', { name, type, dir: 'auto', value: e[name] ?? (type === 'date' ? today() : '') }));
    const form = h('form', { class: 'panel' },
      h('h3', {}, reflection ? 'Looking back' : 'A memory'),
      h('div', { class: 'cols' }, line('date', 'Date', 'date'), !reflection && [line('place', 'Place'), line('company', 'With whom'), line('mood', 'Mood')]),
      reflection ? text('text', 'What do you see differently now?') : [text('impact', 'The impact: what did it make you feel or reconsider?'), text('scene', 'The scene that stayed, and why'), text('letter', 'A personal letter to the film'),
        h('div', { class: 'chips' }, EMOTIONS.map(x => h('label', { class: 'chip' }, h('input', { type: 'checkbox', name: 'emotions', value: x, checked: e.emotions?.includes(x) }), x)))],
      h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn gold' }, 'Save memory'), h('button', { type: 'button', class: 'btn', onclick: async () => { if (await leave()) draw(); } }, 'Cancel')));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const data = new FormData(form);
      const values = Object.fromEntries(data);
      if (!reflection) values.emotions = data.getAll('emotions');
      const entry = { ...e, ...values, id: e.id || generateId('journal'), createdAt: e.createdAt || new Date().toISOString(), ...(parentId ? { parentId } : {}) };
      apply(f => ({ journal: { entries: e.id ? without(f.journal.entries, e, entry) : [...f.journal.entries, entry] } }), true);
    });
    return form;
  }

  function sessions(film) {
    const list = [...film.watchSessions].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const form = h('form', { class: 'panel' }, h('h3', {}, 'Log a viewing'),
      h('div', { class: 'cols' }, field('Date (optional)', h('input', { type: 'date', name: 'date', value: today() })), field('Rating this time', ratingSelect(null, { name: 'rating' }))),
      field('Reflection', h('textarea', { name: 'reflection', dir: 'auto' })),
      h('button', { type: 'submit', class: 'btn gold' }, 'Save viewing'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      const session = { id: generateId('session'), date: v.date || null, rating: v.rating ? Number(v.rating) : null, reflection: v.reflection, createdAt: new Date().toISOString() };
      apply(f => ({ status: 'watched', watchSessions: [...f.watchSessions, session] }), true);
    });
    track(form);
    return h('div', {},
      list.length ? list.map((s, i) => h('div', { class: 'entry' },
        h('p', { class: 'eyebrow' }, `${list.length - i > 1 ? 'Rewatch' : 'Viewing'} · ${when(s.date)}`),
        h('p', {}, stars(s.rating)),
        s.reflection && h('p', { class: 'pre', dir: 'auto' }, s.reflection),
        s.id && h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (await confirmDialog('Delete this viewing?', 'Delete', true)) apply(f => ({ watchSessions: without(f.watchSessions, s) }));
        } }, 'Delete'))) : h('p', { class: 'muted' }, 'No viewings logged yet.'),
      form,
      h('p', { class: 'small muted' }, `Added to NOIR ${when(film.createdAt)} · last changed ${when(film.updatedAt)}`));
  }

  const dialog = openDialog(body, {
    label: filmById(id).title, onClose: () => { flushNotes(); },
    beforeAsk: flushNotes, unsaved: () => pending.has(id), // notes that failed to save
    onDiscard: () => { clearTimeout(pending.get(id)?.timer); pending.delete(id); }
  });
  draw();
}