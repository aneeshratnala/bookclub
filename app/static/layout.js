// Movable widgets: 1, 2 or 3 columns by width. Each column count keeps its own arrangement, saved on this device.
const LAYOUT_KEY = 'bookclub.layout.v1';
const ALL_CARDS = ['a-now','a-where','a-meet','a-notes','a-shelf','a-up','a-verdict','a-quote'];
const DEFAULTS = {
  1: [['a-now','a-where','a-meet','a-notes','a-shelf','a-up','a-verdict','a-quote']],
  2: [['a-now','a-where','a-shelf','a-verdict'], ['a-meet','a-notes','a-up','a-quote']],
  3: [['a-now','a-where','a-quote'], ['a-meet','a-notes'], ['a-shelf','a-up','a-verdict']],
};
const PANEL_W = 440;
const cols = [...document.querySelectorAll('.grid > .lane')];
const card = id => document.querySelector('.card.' + id);
const nCols = () => { const w = innerWidth - (document.body.classList.contains('side-open') && innerWidth >= 900 ? PANEL_W : 0); return w >= 1400 ? 3 : w >= 900 ? 2 : 1; };
let saved = (() => { try { return JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {}; } catch { return {}; } })();
function layoutFor(n) {
  const l = (saved[n] || DEFAULTS[n]).map(c => c.filter(id => ALL_CARDS.includes(id)));
  ALL_CARDS.forEach(id => { if (l.flat().includes(id)) return;            // a widget added later lands where the defaults put it
    const home = DEFAULTS[n].findIndex(c => c.includes(id)), col = l[home], at = col.indexOf(DEFAULTS[n][home][DEFAULTS[n][home].indexOf(id) + 1]);
    at >= 0 ? col.splice(at, 0, id) : col.push(id); });
  return l;
}
let curN = 0, waiting = false;
var drag = null;
function applyLayout(animate) {
  if (drag) { waiting = true; return; }
  const n = nCols(); if (n === curN) return;
  const before = animate === true && curN && !RM() ? new Map(ALL_CARDS.map(id => [id, card(id).getBoundingClientRect()])) : null;
  const focused = document.activeElement, scrolls = [...document.querySelectorAll('.scroll')].map(el => [el, el.scrollTop]);
  if (before) ALL_CARDS.forEach(id => card(id).getAnimations().forEach(a => a.cancel()));
  document.body.style.transition = 'none';
  curN = n; document.documentElement.dataset.cols = n;
  layoutFor(n).forEach((ids, i) => ids.forEach((id, j) => { const el = card(id), ref = cols[i].children[j] || null; if (el !== ref) cols[i].insertBefore(el, ref); }));
  void document.body.offsetWidth;
  requestAnimationFrame(() => { document.body.style.transition = ''; });
  if (focused && focused !== document.body && document.activeElement !== focused) focused.focus({ preventScroll:true });
  scrolls.forEach(([el, y]) => el.scrollTop = y);
  if (!before) return;
  ALL_CARDS.forEach(id => { const el = card(id), a = before.get(id), b = el.getBoundingClientRect(); if (!b.width || !b.height) return;
    const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / b.width, sy = a.height / b.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) return;
    el.animate([{ transformOrigin:'top left', transform:`translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin:'top left', transform:'none' }], { duration:350, easing:GLIDE }); });
}
function readLayout() {
  saved[curN] = cols.slice(0, curN).map(col => [...col.children].map(c => ALL_CARDS.find(id => c.classList.contains(id))).filter(Boolean));
  store.set(LAYOUT_KEY, JSON.stringify(saved));
}
ALL_CARDS.forEach(id => { const b = document.createElement('button'); b.className = 'grip'; b.setAttribute('aria-label', 'Move'); b.textContent = '✥'; card(id).appendChild(b); });
$('editBtn').onclick = () => { closePanel(); const on = document.body.classList.toggle('editing'); $('editBtn').textContent = on ? 'Done' : 'Edit layout'; };
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.grip'); if (!grip || !document.body.classList.contains('editing')) return;
  e.preventDefault();
  const c = grip.closest('.card'), r = c.getBoundingClientRect(), ph = document.createElement('div');
  ph.className = 'ph'; ph.style.height = r.height + 'px'; c.parentNode.insertBefore(ph, c);
  c.classList.add('dragging'); Object.assign(c.style, { width:r.width + 'px', left:r.left + 'px', top:r.top + 'px' });
  drag = { c, ph, dx:e.clientX - r.left, dy:e.clientY - r.top };
  grip.setPointerCapture(e.pointerId);
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  drag.c.style.left = (e.clientX - drag.dx) + 'px'; drag.c.style.top = (e.clientY - drag.dy) + 'px';
  if (e.clientY < 70) scrollBy(0, -12); else if (e.clientY > innerHeight - 70) scrollBy(0, 12);
  const col = cols.slice(0, curN).reduce((best, col) => { const r = col.getBoundingClientRect(), d = Math.abs(e.clientX - (r.left + r.width / 2)); return !best || d < best.d ? { col, d } : best; }, null).col;
  const before = [...col.children].filter(x => x !== drag.c && x !== drag.ph).find(x => { const b = x.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
  before ? col.insertBefore(drag.ph, before) : col.appendChild(drag.ph);
});
function endDrag() {
  if (!drag) return;
  const { c, ph } = drag, from = c.getBoundingClientRect(); drag = null;
  ph.replaceWith(c); c.classList.remove('dragging'); c.removeAttribute('style');
  if (!RM()) { const to = c.getBoundingClientRect(); c.animate([{ transform:`translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform:'none' }], { duration:T, easing:EASE }); }
  readLayout();
  if (waiting) { waiting = false; applyLayout(true); }
}
document.addEventListener('pointerup', endDrag); document.addEventListener('pointercancel', endDrag);
let resizeT; addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(applyLayout, 120); });
applyLayout();
load();
