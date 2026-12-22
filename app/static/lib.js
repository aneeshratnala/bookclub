// Shared page behavior: theme, club data, motion, and book covers.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const T = 250, EASE = 'ease', GLIDE = 'cubic-bezier(.2,.7,.2,1)';
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
// Run before the styles load so the saved theme is used on the first paint.
const THEME_KEY = 'bookclub.theme';
const systemTheme = matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const saved = store.get(THEME_KEY);
  const theme = saved === 'dark' || saved === 'light' ? saved : systemTheme.matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  const control = document.querySelector('[data-theme-toggle]');
  if (control) control.checked = theme === 'dark';
}

applyTheme();
systemTheme.addEventListener('change', applyTheme);
window.addEventListener('storage', event => {
  if (event.key === THEME_KEY || event.key === null) applyTheme();
});
document.addEventListener('DOMContentLoaded', () => {
  const control = document.querySelector('[data-theme-toggle]');
  if (!control) return;
  applyTheme();
  control.addEventListener('change', () => {
    const theme = control.checked ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    store.set(THEME_KEY, theme);
  });
});

const day = (s, o) => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', o || { month:'short', day:'numeric' }) : '';
const daysTo = s => Math.round((new Date(s + 'T12:00:00') - new Date(D.today + 'T12:00:00')) / 864e5);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let D = null, me = 0;
async function api(path, method, body) {
  const r = await fetch(path, method ? { method, headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body || {}) } : undefined);
  if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname); throw new Error('Signed out.'); }
  if (!r.ok) { let m = 'Something went wrong.'; try { const d = (await r.json()).detail; m = typeof d === 'string' ? d : 'That value is out of range.'; } catch {} throw new Error(m); }
  return r.json();
}
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }
// The server says who is signed in; the page never chooses.
async function fetchClub() { const d = await api('/api/club'); me = d.me; return d; }
const member = id => D.members.find(m => m.id === +id);
const who = id => { const m = member(id); return m ? `<span class="who" style="--c:var(--m${m.color})">${esc(m.name)}</span>` : '<span class="who" style="--c:var(--line-strong)">Former reader</span>'; };

// A book with its real cover, and an edge as thick as its page count. No cover: a cloth binding with the title on it.
function book(b) {
  const th = Math.max(2, Math.min(9, Math.round((b.pages || 250) / 90)));
  const plain = `<span class="plain">${esc(b.title)}</span>`;
  return `<span class="bk" style="--c:${/^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#57504a'};--th:${th}px" aria-hidden="true">${
    plain}${b.cover ? `<img src="${esc(b.cover)}" alt="" style="position:relative" onerror="this.remove()">` : ''}</span>`;
}

// Re-render el and animate its height from old to new, so nothing jumps.
function smooth(el, mutate) {
  const h0 = el.getBoundingClientRect().height;
  el.getAnimations().forEach(a => a.id === 'h' && a.cancel());
  mutate();
  const h1 = el.getBoundingClientRect().height;
  if (RM() || !h0 || Math.abs(h1 - h0) < 1) return;
  el.animate([{ height:h0 + 'px', overflow:'hidden' }, { height:h1 + 'px', overflow:'hidden' }], { duration:T, easing:EASE, id:'h' });
}
function segPill(seg, pick) {
  const pill = document.createElement('span'); pill.className = 'pill'; seg.prepend(pill);
  const place = anim => { const b = seg.querySelector('button.on'); if (!b) return;
    if (!anim) pill.style.transition = 'none';
    pill.style.transform = `translateX(${b.offsetLeft}px) scaleX(${b.offsetWidth})`;
    if (!anim) { pill.getBoundingClientRect(); pill.style.transition = ''; } };
  new ResizeObserver(() => place(false)).observe(seg);
  seg.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.classList.contains('on')) return;
    seg.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); place(true); pick && pick(b.dataset.v); });
  place(false);
}
// Who is signed in, and a way out.
function account() {
  const el = $('account'); if (!el || el.dataset.done) return;
  const m = member(me); if (!m) return;
  el.dataset.done = 1;
  el.innerHTML = `<span class="who" style="--c:var(--m${m.color})">${esc(m.name)}</span><button class="link quiet" type="button">Sign out</button>`;
  el.querySelector('button').onclick = async () => { await fetch('/auth/logout', { method:'POST' }); location.href = '/login'; };
  el.hidden = false;
}
// Book search with results that can be added. `row(result)` returns the buttons for one result.
function bookSearch(input, out, buttons, act) {
  let t, seq = 0, res = [];
  input.addEventListener('input', () => { clearTimeout(t); const q = input.value.trim(), my = ++seq;
    if (q.length < 2) { smooth(out, () => out.innerHTML = ''); return; }
    t = setTimeout(async () => {
      if (!out.children.length) smooth(out, () => out.innerHTML = '<li class="empty">Searching…</li>');
      try { const r = await api('/api/search?q=' + encodeURIComponent(q)); if (my !== seq) return; res = r;
        smooth(out, () => out.innerHTML = r.map((b, i) => `<li>${book({ ...b, cover: b.cover_id && `/covers/${b.cover_id}.jpg` })}<div>${esc(b.title)}<span class="sub">${esc(b.author)}${b.year ? ' · ' + b.year : ''}</span></div><div class="actions" style="margin:0">${buttons(i)}</div></li>`).join('') || '<li class="empty">No matches.</li>');
      } catch (e) { if (my === seq) out.innerHTML = `<li class="empty">${esc(e.message)}</li>`; }
    }, 350); });
  out.addEventListener('click', async e => { const b = e.target.closest('button[data-i]'); if (!b) return;
    b.disabled = true;
    try { await act(res[+b.dataset.i], b.dataset.as); input.value = ''; seq++; smooth(out, () => out.innerHTML = ''); }
    catch (err) { toast(err.message); b.disabled = false; } });
}
