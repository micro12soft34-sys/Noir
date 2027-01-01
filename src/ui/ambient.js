/* Poster reflections: each poster on screen spills its own colour onto the wall behind it. */
const canvas = document.createElement('canvas');
canvas.className = 'ambient';
canvas.setAttribute('aria-hidden', 'true');
document.body.prepend(canvas);
const ctx = canvas.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lights = new Map(); // poster element -> how strongly it is lit
let last = 0;

function draw(time) {
  requestAnimationFrame(draw);
  if (time - last < 40) return;
  last = time;
  const w = canvas.width = Math.ceil(innerWidth / 6), h = canvas.height = Math.ceil(innerHeight / 6);
  const t = still ? 0 : time / 1000;
  for (const el of document.querySelectorAll('#main .poster')) if (!lights.has(el)) lights.set(el, 0);
  let i = 0;
  ctx.globalCompositeOperation = 'lighter';
  for (const [el, level] of lights) {
    const r = el.getBoundingClientRect();
    const seen = el.isConnected && r.width > 60 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    const next = level + ((seen ? 1 : 0) - level) * .06; // fade softly in and out
    if (!el.isConnected || (!seen && next < .01)) { lights.delete(el); continue; }
    lights.set(el, next);
    const colour = el.style.getPropertyValue('--edge').trim();
    if (!colour) continue;
    i++;
    const x = (r.left + r.width / 2 + Math.sin(t / 7 + i) * 30) / 6;
    const y = (r.top + r.height / 2 + Math.cos(t / 9 + i) * 30) / 6;
    const size = Math.max(r.width * 1.5, 220) / 6;
    const g = ctx.createRadialGradient(x, y, 0, x, y, size);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'transparent');
    ctx.globalAlpha = .22 * next;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}
requestAnimationFrame(draw);
