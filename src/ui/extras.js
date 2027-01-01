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

function go(step) {
  const next = SECTIONS[SECTIONS.indexOf(current()) + step];
  if (!next || SECTIONS.indexOf(current()) < 0) return;
  location.hash = next;
  main.classList.remove('from-left', 'from-right');
  void main.offsetWidth; // restart the slide
  main.classList.add(step > 0 ? 'from-right' : 'from-left');
}

let start = null;
main.addEventListener('touchstart', e => {
  start = e.touches.length === 1 && !e.target.closest('input, select, textarea') ? e.touches[0] : null;
}, { passive: true });
main.addEventListener('touchend', e => {
  if (!start || document.querySelector('dialog[open]')) return;
  const dx = e.changedTouches[0].clientX - start.clientX, dy = e.changedTouches[0].clientY - start.clientY;
  start = null;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) go(dx < 0 ? 1 : -1);
}, { passive: true });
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
