/* Your cinema universe: every film is a star; drag to turn, pinch or scroll to zoom, tap to open */
import { h } from './dom.js';
import { store } from './store.js';
import { openFilm } from './film.js';

const canvas = h('canvas', {});
const info = h('p', { class: 'uni-info', role: 'status' });
const view = h('dialog', { class: 'universe', 'aria-label': 'Your cinema universe' }, canvas, info,
  h('button', { type: 'button', class: 'btn uni-close', onclick: () => view.close() }, '✕ Close'));
const launch = h('button', { type: 'button', class: 'to-universe', onclick: open }, '✦ Universe');
document.body.append(view, launch);

let stars = [], groups = [], dust = [], frame, turn = 0, tilt = -.35, zoom = 1, speed = .0018;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

function colour(film) {
  try { const c = localStorage.getItem(`noir-edge2:${film.posterUrl}`); if (c) return c; } catch { /* storage blocked */ }
  let n = 0; for (const ch of film.title) n = (n * 31 + ch.codePointAt(0)) % 997;
  return ['#9dbbe3', '#e6c79a', '#9fd8cb', '#c9a8e0', '#f0a7a0'][n % 5];
}

function build() {
  const name = f => f.genres[0] || (f.releaseYear ? `${Math.floor(f.releaseYear / 10) * 10}s` : 'Uncharted');
  const names = [...new Set(store.films.map(name))];
  // each group gets its own region, spread evenly over a sphere
  groups = names.map((label, i) => {
    const y = names.length > 1 ? 1 - 2 * (i + .5) / names.length : 0, r = Math.sqrt(1 - y * y), a = i * 2.4;
    return { label, x: Math.cos(a) * r, y: y * .8, z: Math.sin(a) * r };
  });
  const seen = {};
  stars = store.films.map(film => {
    const g = groups[names.indexOf(name(film))], n = seen[g.label] = (seen[g.label] || 0) + 1;
    const spread = .14 * Math.sqrt(n), a = n * 2.4;
    return { film, x: g.x + Math.cos(a) * spread, y: g.y + Math.sin(a * 1.7) * spread * .6, z: g.z + Math.sin(a) * spread,
      colour: colour(film), group: g.label, size: 6 + (film.userRating || 0) * 1.2, lit: film.status === 'watched' };
  });
  dust = Array.from({ length: 260 }, () => ({ x: Math.random() * 4 - 2, y: Math.random() * 4 - 2, z: Math.random() * 4 - 2 }));
}

function project(p, w, ht) {
  const x = p.x * Math.cos(turn) - p.z * Math.sin(turn), z0 = p.x * Math.sin(turn) + p.z * Math.cos(turn);
  const y = p.y * Math.cos(tilt) - z0 * Math.sin(tilt), z = p.y * Math.sin(tilt) + z0 * Math.cos(tilt);
  const k = 3 / (3 + z), scale = Math.min(w, ht) * .4 * zoom;
  return { sx: w / 2 + x * k * scale, sy: ht / 2 + y * k * scale, k };
}

function draw() {
  const w = canvas.clientWidth, ht = canvas.clientHeight, d = devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(ht * d)) { canvas.width = w * d; canvas.height = ht * d; }
  const c = canvas.getContext('2d');
  c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, w, ht);
  c.fillStyle = '#fff';
  for (const p of dust) { const q = project(p, w, ht); if (q.k > 0) { c.globalAlpha = .18 * q.k; c.fillRect(q.sx, q.sy, 1.4, 1.4); } }
  c.textAlign = 'center';
  for (const s of stars) Object.assign(s, project(s, w, ht));
  // constellation lines join the films of one group
  const last = {};
  c.lineWidth = 1;
  for (const s of stars) {
    const p = last[s.group];
    if (p) { c.globalAlpha = .3 * Math.min(1, s.k); c.strokeStyle = '#9dbbe3'; c.beginPath(); c.moveTo(p.sx, p.sy); c.lineTo(s.sx, s.sy); c.stroke(); }
    last[s.group] = s;
  }
  for (const s of [...stars].sort((a, b) => a.k - b.k)) {
    const r = s.size * s.k * Math.sqrt(zoom);
    c.globalAlpha = Math.min(1, s.k * s.k);
    c.shadowColor = s.colour; c.shadowBlur = r * (s.lit ? 5 : 2.5);
    c.beginPath(); c.arc(s.sx, s.sy, r, 0, 7);
    if (s.lit) { c.fillStyle = s.colour; c.fill(); } else { c.fillStyle = '#05070d'; c.fill(); c.strokeStyle = s.colour; c.lineWidth = 2.5; c.stroke(); }
    c.shadowBlur = 0;
    if (zoom > 1.5 || stars.length < 15) { c.fillStyle = '#ece9f4'; c.font = '11px system-ui'; c.fillText(s.film.title, s.sx, s.sy + r + 13); }
  }
  c.fillStyle = '#9dbbe3'; c.font = '13px Georgia';
  for (const g of groups) { const q = project(g, w, ht); c.globalAlpha = q.k > 1 ? .9 : .25; c.fillText(g.label.toUpperCase(), q.sx, q.sy - 24 * q.k); }
  c.globalAlpha = 1;
}

function loop() { if (!calm && !pointers.size) turn += speed; draw(); frame = requestAnimationFrame(loop); }

function open() {
  build();
  info.textContent = stars.length ? `${stars.length} films · bright = watched, ring = not yet · drag, pinch, tap a star` : 'Add films to light up your universe.';
  view.showModal();
  cancelAnimationFrame(frame); loop();
}
view.addEventListener('close', () => { cancelAnimationFrame(frame); pointers.clear(); });

const pointers = new Map();
let travelled = 0, gap = 0;
const between = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
const setZoom = v => { zoom = Math.min(3.5, Math.max(.6, v)); };
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  if (!pointers.size) travelled = 0;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) { gap = between(); travelled = 99; }
});
canvas.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  travelled += Math.abs(dx) + Math.abs(dy);
  if (pointers.size === 2) { const now = between(); if (gap) setZoom(zoom * now / gap); gap = now; return; }
  turn -= dx * .006; tilt = Math.min(1.3, Math.max(-1.3, tilt - dy * .006));
});
const release = e => pointers.delete(e.pointerId);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('pointerup', e => {
  release(e);
  if (travelled > 8 || pointers.size) return;
  const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  const near = stars.map(s => ({ s, d: Math.hypot(s.sx - x, s.sy - y) })).sort((a, b) => a.d - b.d)[0];
  if (near && near.d < 24) { view.close(); openFilm(near.s.film.id); }
});
canvas.addEventListener('wheel', e => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : .9)); }, { passive: false });
