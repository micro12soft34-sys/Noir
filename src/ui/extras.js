/* Swipe between sections, tonight's pick, milestones, back-to-top */
import { h } from './dom.js';
import { store } from './store.js';
import { openFilm } from './film.js';
import './universe.js';

const SECTIONS = ['home', 'collection', 'favorites', 'journal', 'analytics'];
const main = document.getElementById('main');
const current = () => location.hash.slice(1) || 'home';

const dots = h('div', { class: 'dots', 'aria-hidden': 'true' }, SECTIONS.map(() => h('i', {})));
const markDot = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', SECTIONS[i] === current()));

let animating = false;
function resetMain() {
  main.style.transition = '';
  main.style.transform = '';
  main.style.opacity = '';
  main.classList.remove('dragging');
}

function go(step, commit = true) {
  const idx = SECTIONS.indexOf(current());
  const next = SECTIONS[idx + step];
  if (!commit || idx < 0 || !next || animating) return;
  animating = true;
  const dir = step > 0 ? -1 : 1;
  main.classList.remove('dragging', 'from-left', 'from-right');
  main.style.transition = 'transform 0.24s cubic-bezier(0.32, 0, 0.67, 0), opacity 0.22s ease';
  main.style.transform = `translate3d(${dir * 48}px, 0, 0)`;
  main.style.opacity = '0';
  setTimeout(() => {
    location.hash = next;
    main.style.transition = 'none';
    main.style.transform = `translate3d(${-dir * 52}px, 0, 0)`;
    main.style.opacity = '0';
    void main.offsetWidth;
    main.style.transition = 'transform 0.48s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.44s cubic-bezier(0.22, 1, 0.36, 1)';
    main.style.transform = 'translate3d(0, 0, 0)';
    main.style.opacity = '1';
    setTimeout(() => { resetMain(); animating = false; }, 500);
  }, 210);
}

let start = null, startTime = 0, axis = null, lastDx = 0;
main.addEventListener('touchstart', e => {
  if (animating || document.querySelector('dialog[open]') || e.touches.length !== 1) return;
  if (e.target.closest('input, select, textarea, button, a.btn, nav')) return;
  if (SECTIONS.indexOf(current()) < 0) return;
  start = e.touches[0];
  startTime = performance.now();
  axis = null;
  lastDx = 0;
  main.style.transition = 'none';
}, { passive: true });

main.addEventListener('touchmove', e => {
  if (!start || animating || document.querySelector('dialog[open]')) return;
  const dx = e.touches[0].clientX - start.clientX;
  const dy = e.touches[0].clientY - start.clientY;
  if (!axis) {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
  }
  if (axis !== 'x') return;
  lastDx = dx;
  const idx = SECTIONS.indexOf(current());
  const atEdge = (dx > 0 && idx === 0) || (dx < 0 && idx === SECTIONS.length - 1);
  const shift = atEdge ? dx * 0.22 : Math.max(-135, Math.min(135, dx * 0.68));
  const fade = Math.max(0.55, 1 - Math.abs(shift) / 260);
  main.classList.add('dragging');
  main.style.transform = `translate3d(${shift}px, 0, 0)`;
  main.style.opacity = String(fade);
}, { passive: true });

function finishTouch() {
  if (!start) return;
  const elapsed = Math.max(1, performance.now() - startTime);
  const velocity = Math.abs(lastDx) / elapsed;
  const shouldGo = axis === 'x' && (Math.abs(lastDx) > 58 || (Math.abs(lastDx) > 28 && velocity > 0.35));
  const step = lastDx < 0 ? 1 : -1;
  start = null;
  if (shouldGo && SECTIONS[SECTIONS.indexOf(current()) + step]) {
    go(step);
  } else {
    main.classList.remove('dragging');
    main.style.transition = 'transform 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.32s ease';
    main.style.transform = 'translate3d(0, 0, 0)';
    main.style.opacity = '1';
    setTimeout(resetMain, 400);
  }
  axis = null;
  lastDx = 0;
}
main.addEventListener('touchend', finishTouch, { passive: true });
main.addEventListener('touchcancel', finishTouch, { passive: true });
addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input, select, textarea, dialog, button')) return;
  if (e.key === 'ArrowRight') go(1);
  if (e.key === 'ArrowLeft') go(-1);
});

function tonight() {
  const out = h('span', { class: 'muted' }, 'Let NOIR choose from your watchlist.');
  let last;
  return h('div', { class: 'panel tonight' }, h('h3', {}, 'Tonight’s pick'), out,
    h('button', { type: 'button', class: 'btn gold', onclick: () => {
      const list = store.films.filter(f => f.status !== 'watched' && f.id !== last);
      if (!list.length) { out.textContent = 'Nothing else left to watch.'; return; }
      const film = list[Math.floor(Math.random() * list.length)];
      last = film.id;
      out.replaceChildren(h('button', { type: 'button', class: 'btn', onclick: () => openFilm(film.id) }, `${film.title} →`));
    } }, '🎲 Surprise me'));
}

function milestones() {
  const seen = store.films.filter(f => f.status === 'watched').length;
  return h('div', { class: 'panel' }, h('h3', {}, 'Milestones'), h('div', { class: 'chips' },
    [[1, 'First night'], [10, 'Regular'], [25, 'Cinephile'], [50, 'Curator'], [100, 'Legend']].map(([n, name]) =>
      h('span', { class: `chip${seen >= n ? ' won' : ''}` }, seen >= n ? `★ ${name}` : `${name} · ${seen}/${n}`))));
}

const decorate = () => {
  markDot();
  const page = main.firstElementChild;
  if (current() === 'home' && store.films.length && page && !page.querySelector('.tonight')) page.append(tonight(), milestones());
};
new MutationObserver(decorate).observe(main, { childList: true });

const top = h('button', { type: 'button', class: 'to-top', 'aria-label': 'Back to top', hidden: true, onclick: () => scrollTo({ top: 0, behavior: 'smooth' }) }, '↑');
addEventListener('scroll', () => { top.hidden = scrollY < 500; }, { passive: true });
document.body.append(dots, top);
decorate();