// The dashboard's widgets. Data comes whole from /api/club, already filtered by the server for spoilers.
const opened = new Map();                      // sealed notes opened on purpose, this visit only
let shelfOpen = null, panelId = null, panelFrom = null, quoteAt = 0, starDraft = 0, sig = '';
const allRead = () => [D.current, ...D.finished].filter(Boolean);
const through = b => { const v = D.members.map(m => b.progress[m.id] || 0); return v.length ? Math.min(...v) : 0; };   // chapter everyone has reached
const chOf = (n, b) => b.chapters ? `${n} of ${b.chapters}` : `${n}`;

// ---------- now reading ----------
function renderNow() {
  const b = D.current, el = $('now'), grip = el.querySelector('.grip');
  if (!b) {
    el.innerHTML = `<div class="eyebrow">Now reading</div><div class="hero">Between books</div>
      <div class="byline">${D.shortlist.length ? 'Start one from the Up next shortlist.' : 'Offer a book in Up next to begin.'}</div>`;
  } else {
    const at = through(b), g = D.gathering, stop = g && g.chapter, done = b.chapters && at >= b.chapters;
    const days = b.started ? 1 - daysTo(b.started) : null;
    el.innerHTML = `<div class="now">${book(b)}<div class="now-t">
        <div class="eyebrow">Now reading</div><div class="hero">${esc(b.title)}</div>
        <div class="byline">${esc(b.author)}${b.year ? ' · ' + b.year : ''}</div>
        <div class="at">${done ? 'Finished by everyone' : at ? `Chapter ${chOf(at, b)}` : 'Just starting'}</div>
        <div class="muted small">${done ? 'ready to close and rate' : at ? 'reached by everyone' : b.chapters ? plural(b.chapters, 'chapter') : ''}</div>
        ${b.chapters ? `<div class="track"><div class="fill" style="width:${at / b.chapters * 100}%;background:var(--accent)"></div>${stop ? `<i class="stop" style="left:${stop / b.chapters * 100}%"></i>` : ''}</div>` : ''}</div></div>
      <div class="stats">
        <div class="stat"><div class="eyebrow">Next stop</div><div class="v">${stop ? 'Chapter ' + stop : '—'}</div><div class="muted small">${stop && g.date ? 'by ' + day(g.date) : 'set in Next gathering'}</div></div>
        <div class="stat"><div class="eyebrow">Picked by</div><div class="v">${esc(member(b.picked_by)?.name || '—')}</div><div class="muted small">${days ? 'day ' + days : ''}</div></div>
        ${b.pages ? `<div class="stat"><div class="eyebrow">Length</div><div class="v">${b.pages}</div><div class="muted small">pages, typical edition</div></div>` : ''}
      </div>
      <div class="actions">${b.chapters ? '' : '<button class="link" data-act="chapters">Set chapter count</button>'}<button class="link quiet" data-act="finish">Finish book</button></div>`;
  }
  if (grip) el.appendChild(grip);
}
let armed = 0;
$('now').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'chapters') return location.assign('/books');
  if (Date.now() - armed > 4000) { armed = Date.now(); b.textContent = 'Tap again to finish'; setTimeout(() => { if (b.isConnected) b.textContent = 'Finish book'; }, 4000); return; }
  armed = 0; act(() => api(`/api/books/${D.current.id}/finish`, 'POST')); });

// ---------- where everyone is ----------
function renderReaders() {
  const b = D.current, stop = D.gathering && D.gathering.chapter;
  $('whereSum').textContent = b && stop ? `next stop: ch. ${stop}` : '';
  if (!b) { $('readers').innerHTML = '<li class="empty">Nothing to follow until a book starts.</li>'; return; }
  if ($('readers').dataset.key !== b.id + ':' + me + ':' + D.members.map(m => m.id + m.name).join() + ':' + b.chapters + ':' + stop) {
    $('readers').dataset.key = b.id + ':' + me + ':' + D.members.map(m => m.id + m.name).join() + ':' + b.chapters + ':' + stop;
    $('readers').innerHTML = D.members.map(m => `<li data-id="${m.id}"><div class="row">${who(m.id)}<span class="step">
        ${m.id === me ? '<button class="round" data-d="-1" aria-label="Back one chapter">−</button>' : ''}<span class="num"></span>
        ${m.id === me ? '<button class="round" data-d="1" aria-label="Forward one chapter">+</button>' : ''}</span></div>
      ${b.chapters ? `<div class="track"><div class="fill" style="background:var(--m${m.color})"></div>${stop ? `<i class="stop" style="left:${stop / b.chapters * 100}%"></i>` : ''}</div>` : ''}</li>`).join('');
    void $('readers').offsetWidth;
  }
  D.members.forEach(m => { const li = $('readers').querySelector(`[data-id="${m.id}"]`), n = b.progress[m.id] || 0;
    li.querySelector('.num').textContent = !n ? 'Not started' : b.chapters && n >= b.chapters ? 'Finished' : 'Ch. ' + chOf(n, b);
    const f = li.querySelector('.fill'); if (f) f.style.width = Math.min(100, n / b.chapters * 100) + '%';
    li.querySelectorAll('[data-d]').forEach(x => x.disabled = x.dataset.d < 0 ? n <= 0 : !!b.chapters && n >= b.chapters); });
}
let progT, pending = false;
$('readers').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (!b) return;   // quick taps add up, then save once
  const c = D.current, who = me, n = Math.max(0, Math.min(c.chapters || 500, (c.progress[me] || 0) + +b.dataset.d));
  c.progress[me] = n; pending = true; renderReaders(); renderNow();
  clearTimeout(progT); progT = setTimeout(async () => { try { await api('/api/progress', 'POST', { member_id:who, chapter:n }); } catch (err) { toast(err.message); } pending = false; load(); }, 450); });

// ---------- margin notes ----------
const KIND = { note:'Note', quote:'Passage', question:'To discuss' };
function noteRow(n, b, opts = {}) {
  const text = n.sealed ? opened.get(n.id) : n.text;
  return `<li class="${n.discussed && opts.tick ? 'done' : ''}" data-note="${n.id}"><div class="meta">${who(n.member_id)}<span>Ch. ${n.chapter}</span>${opts.tick ? '' : `<span>${KIND[n.kind]}</span>`}
      ${!n.sealed && opts.tick ? `<button class="link quiet" data-tick="${n.discussed ? 0 : 1}">${n.discussed ? 'Reopen' : 'Mark discussed'}</button>` : ''}
      ${n.member_id === me ? '<button class="link quiet" data-del>Remove</button>' : ''}</div>
    ${text == null ? `<div class="sealed"><span>Waiting at chapter ${n.chapter}</span><button class="link quiet" data-open>Open anyway</button></div>`
      : `<div class="txt ${n.kind}">${n.kind === 'quote' ? `“${esc(text)}”` : esc(text)}</div>`}</li>`;
}
function renderNotes() {
  const b = D.current;
  $('noteAdd').hidden = !b; if (!b) $('notePop').classList.remove('open');
  $('notes').innerHTML = b ? b.notes.filter(n => n.kind !== 'question').map(n => noteRow(n, b)).join('') || '<li class="empty">No notes yet.</li>' : '<li class="empty">Notes open with the next book.</li>';
}
document.addEventListener('click', async e => {
  const li = e.target.closest('[data-note]'), b = e.target.closest('button'); if (!li || !b) return;
  const id = +li.dataset.note;
  if ('open' in b.dataset) { try { opened.set(id, (await api(`/api/notes/${id}/text`)).text); render(); } catch (err) { toast(err.message); } }
  else if ('tick' in b.dataset) act(() => api(`/api/notes/${id}/discussed`, 'POST', { discussed: b.dataset.tick === '1' }));
  else if ('del' in b.dataset) act(() => api(`/api/notes/${id}?me=${me}`, 'DELETE'));
});
let kind = 'note';
const HINT = { note:'A thought, for whoever gets there next', quote:'A passage worth keeping', question:'Something to raise at the gathering' };
segPill($('kindSeg'), v => { kind = v; $('noteText').placeholder = HINT[v]; });
function pop(btn, box, open) { const on = open ?? !$(box).classList.contains('open'); $(box).classList.toggle('open', on); $(btn).setAttribute('aria-expanded', on); return on; }
$('noteAdd').onclick = () => { if (pop('noteAdd', 'notePop')) { $('noteCh').value = D.current.progress[me] || 0; $('noteText').focus({ preventScroll:true }); } };
$('noteForm').onsubmit = e => { e.preventDefault(); if (!$('noteText').value.trim()) return $('noteText').focus();
  act(async () => { await api('/api/notes', 'POST', { member_id:me, book_id:D.current.id, kind, chapter:+$('noteCh').value, text:$('noteText').value }); $('noteText').value = ''; pop('noteAdd', 'notePop', false); }); };

// ---------- next gathering ----------
function pace(b, g) {
  if (!b || !g || !g.chapter || !g.date) return '';
  const left = g.chapter - (b.progress[me] || 0), d = daysTo(g.date);
  if (left <= 0) return `${esc(member(me).name)} is there already.`;
  if (d <= 0) return '';
  return `${esc(member(me).name)}: ${plural(left, 'chapter')} in ${plural(d, 'day')}, about ${left <= d ? (Math.floor(d / left) === 1 ? 'one a day' : `one every ${Math.floor(d / left)} days`) : Math.ceil(left / d) + ' a day'}.`;
}
function renderMeet() {
  const g = D.gathering, b = D.current, d = g && g.date ? daysTo(g.date) : null, link = g && /^https?:\/\//i.test(g.place);
  $('meetIn').textContent = d == null ? 'Not set yet' : d < 0 ? 'Already happened' : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`;
  $('meetEdit').textContent = d == null ? 'Set' : 'Change';
  const qs = b ? b.notes.filter(n => n.kind === 'question').sort((a, z) => a.discussed - z.discussed || a.chapter - z.chapter) : [];
  const time = g && g.time ? new Date('2000-01-01T' + g.time).toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' }) : '';
  $('meet').innerHTML = (d == null ? '<div class="empty">No date yet.</div>' : `<div class="when">${day(g.date, { weekday:'long', month:'long', day:'numeric' })}</div>
      <div class="muted">${[time, link ? `<a href="${esc(g.place)}" target="_blank" rel="noopener noreferrer" style="color:inherit">Join link</a>` : esc(g.place)].filter(Boolean).join(' · ')}</div>
      ${g.chapter && b ? `<div style="margin-top:12px">Read through chapter ${g.chapter}. <span class="muted">${pace(b, g)}</span></div>` : ''}
      ${d >= 0 ? `<div class="answers">${D.members.map(m => { const r = g.replies[m.id]; return `<span>${who(m.id)} <span class="tag ${r === true ? 'good' : r === false ? 'warn' : ''}">${r === true ? 'Works' : r === false ? 'Can’t' : 'No answer'}</span></span>`; }).join('')}</div>
      <div class="actions">${g.replies[me] === true ? '' : '<button class="link" data-ok="1">Works for me</button>'}${g.replies[me] === false ? '' : '<button class="link quiet" data-ok="0">Can’t make it</button>'}<button class="link quiet" data-week>Push back a week</button></div>` : ''}`)
    + (b ? `<div class="eyebrow" style="margin-top:22px">To talk about</div><ul class="list" style="margin-top:8px">${qs.map(n => noteRow(n, b, { tick:true })).join('') || '<li class="empty">Nothing raised yet. Add one in Margin notes as “To discuss”.</li>'}</ul>` : '');
}
$('meetEdit').onclick = () => { if (!pop('meetEdit', 'meetPop')) return; const g = D.gathering || {};
  $('mDate').value = g.date || ''; $('mTime').value = g.time || ''; $('mPlace').value = g.place || ''; $('mCh').value = g.chapter || ''; };
const putMeet = o => api('/api/gathering', 'PUT', o);
$('meetForm').onsubmit = e => { e.preventDefault(); act(async () => { await putMeet({ date:$('mDate').value || null, time:$('mTime').value || null, place:$('mPlace').value, chapter:+$('mCh').value || null }); pop('meetEdit', 'meetPop', false); }); };
$('meet').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const g = D.gathering;
  if ('ok' in b.dataset) act(() => api('/api/replies', 'POST', { member_id:me, ok:b.dataset.ok === '1' }));
  if ('week' in b.dataset) { const x = new Date(g.date + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 7);
    act(() => putMeet({ date:x.toISOString().slice(0, 10), time:g.time, place:g.place, chapter:g.chapter })); } });

// ---------- up next: the picker offers up to three, the others choose, the picker settles a tie ----------
let starting = null;
function renderUp() {
  const t = member(D.turn), mine = D.turn === me, s = D.shortlist;
  $('upTurn').innerHTML = t ? `${esc(t.name)}’s turn to pick` : 'Shortlist';
  const top = s.length ? s[0].votes.length : 0, lead = s.filter(b => b.votes.length === top);
  $('offers').innerHTML = s.map(b => `<li data-book="${b.id}">${book(b)}<div>${esc(b.title)}<span class="sub">${esc(b.author)}${b.pages ? ` · ${b.pages} pages` : ''}</span>
      ${b.votes.length ? `<span class="sub">${b.votes.map(who).join(' ')}</span>` : ''}${top && lead.length === 1 && lead[0] === b ? '<span class="tag good" style="margin-top:4px">Leading</span>' : ''}</div>
      <div class="actions" style="margin:0;flex-direction:column;align-items:flex-end;gap:8px">${mine ? '' : `<button class="link${b.votes.includes(me) ? ' quiet' : ''}" data-vote aria-pressed="${b.votes.includes(me)}">${b.votes.includes(me) ? 'Undo' : 'Choose'}</button>`}
        ${D.current ? '' : '<button class="link" data-start>Start</button>'}<button class="link quiet" data-drop>Remove</button></div>
      ${starting === b.id ? `<form class="form" data-go style="grid-column:1/-1"><label class="field">Chapters<input type="number" name="n" min="1" max="500" value="${b.chapters || ''}" placeholder="?"></label><button class="btn solid">Start reading</button><span class="muted small" style="flex:1 1 140px">The count is in the book’s contents page. It can be added later.</span></form>` : ''}</li>`).join('')
    || '<li class="empty" style="display:block">Nothing offered yet.</li>';
  $('upAdd').hidden = s.length >= 3; if (s.length >= 3) pop('upAdd', 'upPop', false);
}
$('upAdd').onclick = () => { if (pop('upAdd', 'upPop')) $('upQ').focus({ preventScroll:true }); };
bookSearch($('upQ'), $('upFound'), i => `<button class="link" data-i="${i}">Offer</button>`, async b => { await api('/api/books', 'POST', { ...b, status:'shortlist', picked_by:D.turn }); pop('upAdd', 'upPop', false); await load(); });
$('offers').addEventListener('click', e => { const b = e.target.closest('button'), li = e.target.closest('[data-book]'); if (!b || !li) return; const id = +li.dataset.book;
  if ('vote' in b.dataset) act(() => api('/api/votes', 'POST', { member_id:me, book_id:id }));
  if ('drop' in b.dataset) act(() => api('/api/books/' + id, 'DELETE'));
  if ('start' in b.dataset) { starting = starting === id ? null : id; smooth(document.querySelector('.a-up'), renderUp); } });
$('offers').addEventListener('submit', e => { e.preventDefault(); const id = +e.target.closest('[data-book]').dataset.book, n = +e.target.n.value || null;
  act(async () => { await api(`/api/books/${id}/start`, 'POST', { chapters:n }); starting = null; }); });

// ---------- commonplace book: a passage a week, never one from a chapter not reached ----------
function renderQuote() {
  const qs = allRead().flatMap(b => b.notes.filter(n => n.kind === 'quote' && !n.sealed).map(n => ({ ...n, b }))).sort((a, z) => a.id - z.id);
  $('qPrev').disabled = $('qNext').disabled = qs.length < 2;
  if (!qs.length) { $('quote').innerHTML = '<div class="empty">Save a passage in Margin notes and it appears here.</div>'; return; }
  const week = Math.floor(new Date(D.today + 'T12:00:00') / 6048e5), q = qs[(((week + quoteAt) % qs.length) + qs.length) % qs.length];
  $('quote').innerHTML = `<div class="passage">“${esc(q.text)}”</div><div class="muted">${esc(q.b.title)}, ch. ${q.chapter} · kept by ${esc(member(q.member_id)?.name || 'a former reader')}</div>`;
}
const turnQuote = d => { quoteAt += d; smooth(document.querySelector('.a-quote'), renderQuote); $('quote').animate([{ opacity:0, transform:RM() ? 'none' : `translateX(${d * 12}px)` }, { opacity:1, transform:'none' }], { duration:T, easing:EASE }); };
$('qPrev').onclick = () => turnQuote(-1); $('qNext').onclick = () => turnQuote(1);

// ---------- books ----------
const avg = b => { const s = b.ratings.by.map(r => r.stars); return b.ratings.revealed ? s.reduce((a, x) => a + x, 0) / s.length : null; };
const gap = b => { const s = b.ratings.by.map(r => r.stars); return Math.max(...s) - Math.min(...s); };
function shelfRow(b) {
  const a = avg(b), open = shelfOpen === b.id, cur = b.status === 'current';
  const [big, small] = cur ? [`Ch. ${through(b)}`, b.chapters ? `of ${b.chapters}` : 'so far'] : a != null ? [a.toFixed(1), 'out of 5'] : ['—', `${b.ratings.by.filter(r => r.rated).length} of ${b.ratings.by.length} rated`];
  return `<li class="${open ? 'open' : ''}" data-id="${b.id}"><button class="row" aria-expanded="${open}">${book(b)}<span>${esc(b.title)}<span class="sub">${esc(b.author)}${b.finished ? ' · ' + day(b.finished, { month:'short', year:'numeric' }) : ''}</span></span>
      <span class="fig num">${big}<small>${small}</small></span><span class="chev">›</span></button><div class="pop${open ? ' open' : ''}"><div><div class="mi">${details(b)}</div></div></div></li>`;
}
function details(b) {
  const r = [['Picked by', esc(member(b.picked_by)?.name || '—')], b.started && ['Started', day(b.started, { month:'short', day:'numeric', year:'numeric' })],
    b.finished && ['Finished', day(b.finished, { month:'short', day:'numeric', year:'numeric' })], b.pages && ['Pages', b.pages], b.chapters && ['Chapters', b.chapters],
    b.status === 'finished' && b.ratings.revealed && b.ratings.by.length > 1 && ['Widest gap in ratings', gap(b) ? gap(b) + ' stars' : 'None']];
  return `<dl>${r.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}
function renderShelf() {
  const f = D.finished, pages = f.reduce((s, b) => s + (b.pages || 0), 0);
  $('shelfSum').textContent = f.length ? `${plural(f.length, 'book')} · ${pages.toLocaleString()} pages` : '';
  $('shelfNow').innerHTML = D.current ? shelfRow(D.current) : '<li class="empty">Between books.</li>';
  $('shelfDone').innerHTML = f.map(shelfRow).join('') || '<li class="empty">Finished books collect here.</li>';
}
document.querySelector('.shelf').addEventListener('click', e => { const row = e.target.closest('.row'); if (!row) return;
  const li = row.closest('li'), id = +li.dataset.id, opening = shelfOpen !== id;
  document.querySelectorAll('.shelf li.open').forEach(o => { if (o !== li) setOpen(o, false); });                 // one open at a time
  setOpen(li, opening); shelfOpen = opening ? id : null;
  if (opening) { openPanel(id, row); if (innerWidth >= 900) setTimeout(() => li.scrollIntoView({ behavior:RM() ? 'auto' : 'smooth', block:'nearest' }), 420); } else closePanel(); });
function setOpen(li, on) { li.classList.toggle('open', on); li.querySelector('.pop').classList.toggle('open', on); li.querySelector('.row').setAttribute('aria-expanded', on); }

// ---------- side panel ----------
function fillPanel() {
  const b = allRead().find(x => x.id === panelId); if (!b) return closePanel();
  const a = avg(b), y = $('detail').scrollTop;
  $('dName').textContent = b.title;
  $('dBody').innerHTML = `${book(b)}<div class="muted">${esc(b.author)}${b.year ? ' · ' + b.year : ''}</div>
    ${b.status === 'finished' ? `<div class="eyebrow">The club’s rating</div><div class="when" style="margin-top:4px">${a != null ? a.toFixed(1) + ' <span class="muted" style="font-family:Inter">out of 5</span>' : 'Still sealed'}</div>` : ''}
    <div style="margin-top:18px">${details(b)}</div>
    ${b.status === 'finished' ? `<div class="eyebrow">Verdicts</div>${verdictLines(b)}${b.ratings.revealed ? '' : `<div class="actions"><span class="muted small">Rate it in The verdict.</span></div>`}` : ''}
    <div class="eyebrow">Notes and passages · ${b.notes.length}</div><ul class="list scroll" style="margin-top:8px">${b.notes.map(n => noteRow(n, b)).join('') || '<li class="empty">None written.</li>'}</ul>`;
  $('detail').scrollTop = y;
}
function openPanel(id, from) { panelId = id; panelFrom = from; $('detail').scrollTop = 0; fillPanel();
  $('detail').classList.add('open'); $('scrim').classList.add('open'); document.body.classList.add('side-open'); applyLayout(true); }
function closePanel() { if (!panelId) return; const back = panelFrom; panelId = panelFrom = null; shelfOpen = null;
  document.querySelectorAll('.shelf li.open').forEach(o => setOpen(o, false));
  if (back && $('detail').contains(document.activeElement) && back.isConnected) back.focus({ preventScroll:true });
  $('detail').classList.remove('open'); $('scrim').classList.remove('open'); document.body.classList.remove('side-open'); applyLayout(true); }
$('dClose').onclick = closePanel; $('scrim').onclick = closePanel;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });

// ---------- the verdict ----------
const verdictLines = b => `<ul class="lines">${b.ratings.by.map(r => `<li>${who(r.member_id)} <span class="muted">${r.stars != null ? r.stars + ' · ' + (esc(r.line) || 'no comment') : r.rated ? 'sealed' : 'not yet rated'}</span></li>`).join('')}</ul>`;
let vKey = '';
function renderVerdict() {
  const b = D.finished.find(x => !x.ratings.revealed) || D.finished[0];
  if (!b) { $('verdict').innerHTML = '<div class="empty">Opens when the first book is finished.</div>'; vKey = ''; return; }
  const R = b.ratings, my = R.by.find(r => r.member_id === me), key = JSON.stringify([b.id, me, R]);
  if (key === vKey) return; vKey = key;                               // a half-typed verdict survives a refresh
  starDraft = my?.stars || 0;
  const head = `<div class="vb">${book(b)}<div>${esc(b.title)}<span class="sub">${esc(b.author)}</span></div></div>`;
  if (R.revealed) { $('verdict').innerHTML = `${head}<div class="scores">${R.by.map(r => `<div>${who(r.member_id)}<div class="big">${r.stars}</div></div>`).join('')}</div>
      <ul class="lines">${R.by.filter(r => r.line).map(r => `<li>${who(r.member_id)} <span class="muted">${esc(r.line)}</span></li>`).join('')}</ul>`; return; }
  $('verdict').innerHTML = `${head}<div class="answers">${R.by.map(r => `<span>${who(r.member_id)} <span class="tag ${r.rated ? 'good' : ''}">${r.rated ? 'Sealed' : 'Waiting'}</span></span>`).join('')}</div>
    <form id="rateForm" style="margin-top:16px"><div class="form" style="align-items:center"><div class="stars" role="group" aria-label="Rating">${[1,2,3,4,5].map(i => `<button type="button" data-s="${i}" aria-label="${plural(i, 'star')}">★</button>`).join('')}</div><span class="muted" id="starNum"></span></div>
      <div class="form" style="margin-top:8px"><input class="grow" id="rateLine" maxlength="200" placeholder="One line on it, optional" aria-label="One line on it" value="${esc(my?.line || '')}"><button class="btn solid">${my?.rated ? 'Change' : 'Seal it'}</button></div></form>`;
  const paint = () => { $('verdict').querySelectorAll('[data-s]').forEach(x => { x.classList.toggle('on', +x.dataset.s <= starDraft); x.classList.toggle('half', starDraft === x.dataset.s - .5); });
    $('starNum').textContent = starDraft ? `${starDraft} of 5` : 'Tap twice for a half'; };
  paint();
  $('verdict').querySelectorAll('[data-s]').forEach(x => x.onclick = () => { const s = +x.dataset.s; starDraft = starDraft === s ? s - .5 : s; paint(); });
  $('rateForm').onsubmit = e => { e.preventDefault(); if (!starDraft) return toast('Pick a rating first.'); act(() => api('/api/ratings', 'POST', { member_id:me, book_id:b.id, stars:starDraft, line:$('rateLine').value })); };
}

// ---------- load ----------
const WIDGETS = [['.a-now', renderNow], ['.a-where', renderReaders], ['.a-notes', renderNotes], ['.a-meet', renderMeet], ['.a-up', renderUp], ['.a-quote', renderQuote], ['.a-shelf', renderShelf], ['.a-verdict', renderVerdict]];
function render() {
  $('badge').textContent = D.sample ? 'Sample club' : '';
  $('setup').hidden = !!D.members.length; $('home').hidden = $('editBtn').hidden = !D.members.length;
  if (!D.members.length) return;
  WIDGETS.forEach(([q, f]) => smooth(document.querySelector(q), f));
  if (panelId) fillPanel();
}
let seq = 0;
async function load(quiet) {
  const my = ++seq;
  try { const d = await fetchClub(); if (my !== seq || pending) return;
    const s = JSON.stringify(d) + me; if (quiet && s === sig) return;          // nothing new: leave the page alone
    sig = s; D = d; if (!$('meSeg').children.length || quiet || $('meSeg').childElementCount - 1 !== D.members.length) readerSwitch(switchReader); render();
  } catch (e) { toast(e.message === 'Failed to fetch' ? 'Can’t reach the club’s server.' : e.message); }
}
function switchReader() { opened.clear(); vKey = ''; pop('noteAdd', 'notePop', false); load(); }
async function act(fn) { try { await fn(); } catch (e) { toast(e.message); } await load(); }
$('setupNames').innerHTML = [1,2,3].map(i => `<label class="field grow">Reader ${i}${i === 3 ? ' (optional)' : ''}<input name="n" maxlength="30" ${i < 3 ? 'required' : ''} autocomplete="off"></label>`).join('');
$('setupForm').onsubmit = e => { e.preventDefault(); const names = [...e.target.querySelectorAll('[name=n]')].map(x => x.value.trim()).filter(Boolean);
  if (new Set(names.map(n => n.toLowerCase())).size < names.length) return toast('Each reader needs a different name.');
  act(async () => { for (const name of names) await api('/api/members', 'POST', { name }); }); };
const idle = () => !drag && !document.querySelector('input:focus, textarea:focus') && !pending;
setInterval(() => document.visibilityState === 'visible' && idle() && load(true), 20000);      // the others' changes show up by themselves
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && idle() && load(true));
