/** DOM helpers. All text goes in as text nodes; innerHTML is never used. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  const { value, ...rest } = props || {};
  for (const [key, v] of Object.entries(rest)) {
    if (v == null || v === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), v);
    else if (key === 'class') el.className = v;
    else if (key === 'checked') el.checked = true;
    else el.setAttribute(key, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c != null && c !== false && c !== ''));
  if (value != null) el.value = value; // after children so <select> works
  return el;
}

export function safeUrl(url) {
  try { const u = new URL(url); return u.protocol === 'https:' ? u.href : null; }
  catch { return null; }
}

export function link(url, text) {
  const href = safeUrl(url);
  return href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text) : h('span', {}, text);
}

export function toast(message, { error = false, action, onAction } = {}) {
  const box = document.getElementById('toasts');
  const el = h('div', { class: `toast${error ? ' error' : ''}`, role: error ? 'alert' : null }, h('span', {}, message));
  if (action) el.append(h('button', { type: 'button', class: 'btn', onclick: () => { el.remove(); onAction(); } }, action));
  el.append(h('button', { type: 'button', class: 'btn', 'aria-label': 'Dismiss', onclick: () => el.remove() }, '✕'));
  // A toast must stay visible above an open modal dialog.
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  (open || box).append(el);
  if (!error) setTimeout(() => el.remove(), action ? 12000 : 3500);
}

const snapshot = form => JSON.stringify([...new FormData(form)]);
/** Remember a form's starting values, so unsaved changes can be detected (typed or filled by code). */
export const track = form => { form.dataset.initial = snapshot(form); };
export const isDirty = root => [...root.querySelectorAll('form[data-initial]')].some(f => snapshot(f) !== f.dataset.initial);

/**
 * Every way of closing (button, Escape, Android back) goes through the same guard.
 * Use dialog.askClose() for user actions and dialog.done() after a successful save or delete.
 */
export function openDialog(content, { label, onClose, unsaved, beforeAsk, onDiscard } = {}) {
  const dialog = h('dialog', { 'aria-label': label }, content);
  const dirty = () => isDirty(dialog) || Boolean(unsaved?.());
  let forced = false, asking = null;
  dialog.done = () => { forced = true; dialog.close(); };
  dialog.askClose = () => asking ??= (async () => {
    await beforeAsk?.();
    if (dirty()) {
      if (!await confirmDialog('Discard what you typed and have not saved?', 'Discard', true)) return;
      onDiscard?.();
    }
    dialog.done();
  })().finally(() => { asking = null; });
  dialog.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dialog.askClose(); } });
  dialog.addEventListener('cancel', e => { if (dirty()) { e.preventDefault(); dialog.askClose(); } });
  dialog.addEventListener('close', () => {
    // A browser may force a second back/Escape through: reopen rather than lose the text.
    if (!forced && dirty()) { dialog.showModal(); dialog.askClose(); return; }
    dialog.remove(); onClose?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function confirmDialog(message, confirmText = 'Confirm', danger = false) {
  return new Promise(resolve => {
    let answer = false;
    const d = openDialog(h('div', { class: 'dlg narrow' },
      h('p', { class: 'pre' }, message),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel'),
        h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'gold'}`, onclick: () => { answer = true; d.close(); } }, confirmText))),
    { label: 'Confirm', onClose: () => resolve(answer) });
  });
}

export function downloadText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
