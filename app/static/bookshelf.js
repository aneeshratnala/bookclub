const LABEL = { current:'Reading', finished:'Read', shortlist:'Shortlist' };
const VIEW_KEY = 'bookclub.shelf.view';
let view = store.get(VIEW_KEY) === 'flipbook' ? 'flipbook' : 'gallery';
let books = [], firstBook = 0;

function coverCard(item) {
  return `<a class="cover-card" href="/reader/${item.id}">
    ${book(item)}
    <span class="cover-title">${esc(item.title)}</span>
    ${item.author ? `<span class="cover-author">${esc(item.author)}</span>` : ''}
    <span class="cover-status">${LABEL[item.status]}</span>
  </a>`;
}

function catalogueEntry(item) {
  const facts = [
    item.year && ['First published', item.year],
    item.pages && ['Pages', item.pages],
    item.chapters && ['Chapters', item.chapters],
  ].filter(Boolean);
  return `<div class="catalogue-plate">
      <a class="plate-cover" href="/reader/${item.id}" aria-label="Open PDF reader for ${esc(item.title)}">${book(item)}</a>
    </div>
    <div class="catalogue-entry">
      <span class="entry-status">${LABEL[item.status]}</span>
      <h2>${esc(item.title)}</h2>
      ${item.author ? `<p class="entry-author">${esc(item.author)}</p>` : ''}
      ${facts.length ? `<dl class="entry-details">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : ''}
      <a class="btn solid entry-link" href="/reader/${item.id}">Open PDF reader</a>
    </div>`;
}

function paintShelf(direction = 0) {
  const gallery = $('cover-gallery'), flipbook = $('flipbook-view');
  $('shelf-empty').hidden = Boolean(books.length);
  gallery.hidden = !books.length || view !== 'gallery';
  flipbook.hidden = !books.length || view !== 'flipbook';
  for (const button of $('shelf-view').querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', button.dataset.view === view);
  if (gallery.hidden && flipbook.hidden) return;
  if (view === 'gallery') {
    gallery.innerHTML = books.map(item => `<li>${coverCard(item)}</li>`).join('');
    return;
  }
  firstBook = Math.min(firstBook, books.length - 1);
  const spread = $('book-spread');
  spread.innerHTML = catalogueEntry(books[firstBook]);
  $('previous-spread').disabled = firstBook === 0;
  $('next-spread').disabled = firstBook === books.length - 1;
  $('spread-count').textContent = (firstBook + 1) + ' of ' + books.length;
  if (direction && !RM()) {
    spread.querySelector('.catalogue-entry').animate(
      [{ opacity:0.5, transform:`perspective(1050px) rotateY(${direction * -12}deg) translateX(${direction * 6}px)` },
       { opacity:1, transform:'none' }],
      { duration:240, easing:GLIDE }
    );
  }
}

$('shelf-view').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button || button.dataset.view === view) return;
  view = button.dataset.view;
  store.set(VIEW_KEY, view);
  paintShelf();
});
$('previous-spread').addEventListener('click', () => {
  firstBook = Math.max(0, firstBook - 1);
  paintShelf(-1);
});
$('next-spread').addEventListener('click', () => {
  firstBook += 1;
  paintShelf(1);
});

async function load() {
  D = await fetchClub();
  books = [D.current, ...D.shortlist, ...D.finished].filter(Boolean);
  paintShelf();
  $('all').innerHTML = books.map(b => `<li data-id="${b.id}">${book(b)}<div>${esc(b.title)} <span class="tag">${LABEL[b.status]}</span><span class="sub">${esc(b.author)}</span>
      <div class="form" style="margin-top:8px"><label class="field">Chapters<input type="number" min="1" max="500" data-f="chapters" value="${b.chapters || ''}"></label>
        <label class="field">Pages<input type="number" min="1" max="20000" data-f="pages" value="${b.pages || ''}"></label>
        ${b.work_key ? '<button class="link quiet" data-covers>Change cover</button>' : ''}
        <a class="link" href="/reader/${b.id}">PDF reader</a>
        ${b.status === 'finished' ? `<label class="field">Finished<input type="date" data-f="finished" value="${b.finished || ''}"></label>` : ''}</div><div class="covers" hidden></div></div>
      ${b.status === 'current' ? '<span></span>' : '<button class="link quiet" data-drop>Remove</button>'}</li>`).join('') || '<li class="empty" style="display:block">No books yet.</li>';
  $('people').innerHTML = D.members.map(m => `<form class="form" data-id="${m.id}" style="margin-top:12px;align-items:center"><span class="who" style="--c:var(--m${m.color})"></span><input class="grow" name="n" value="${esc(m.name)}" maxlength="30" aria-label="Name"><button class="btn">Rename</button></form>`).join('')
    + (D.members.length < D.max_members ? `<form class="form" style="margin-top:12px"><input class="grow" name="n" placeholder="New reader" maxlength="30" aria-label="New reader"><button class="btn solid">Add</button></form>` : '');
}
const act = async (fn, ok) => { try { await fn(); if (ok) toast(ok); } catch (e) { toast(e.message); } await load(); };
bookSearch($('q'), $('found'), i => `${D.shortlist.length < 3 ? `<button class="link" data-i="${i}" data-as="shortlist">Shortlist</button>` : ''}<button class="link quiet" data-i="${i}" data-as="finished">Already read</button>`,
  async (b, as) => { await api('/api/books', 'POST', { ...b, status:as, picked_by: as === 'shortlist' ? D.turn || null : null }); await load(); });
$('all').addEventListener('change', e => { const f = e.target.dataset.f; if (f && e.target.value) act(() => api('/api/books/' + e.target.closest('li').dataset.id, 'PATCH', { [f]: f === 'finished' ? e.target.value : +e.target.value }), 'Saved'); });
$('all').addEventListener('click', async e => { const li = e.target.closest('li'), pick = e.target.closest('[data-cover]');
  if (pick) return act(() => api('/api/books/' + li.dataset.id, 'PATCH', { cover_id:+pick.dataset.cover }), 'Cover changed');
  if (!e.target.closest('[data-covers]')) return;
  const box = li.querySelector('.covers'); if (!box.hidden) { smooth(li, () => box.hidden = true); return; }
  try { const ids = await api(`/api/books/${li.dataset.id}/covers`); smooth(li, () => { box.hidden = false; box.innerHTML = ids.map(i => `<button data-cover="${i}" aria-label="Use this cover"><img src="/covers/${i}.jpg" alt="" onerror="this.parentNode.remove()"></button>`).join('') || '<span class="muted">No other covers.</span>'; }); }
  catch (err) { toast(err.message); } });
$('all').addEventListener('click', e => { const b = e.target.closest('[data-drop]'); if (!b) return;
  if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'Remove'; } }, 4000); return; }
  act(() => api('/api/books/' + b.closest('li').dataset.id, 'DELETE'), 'Removed'); });
$('people').addEventListener('submit', e => { e.preventDefault(); const id = e.target.dataset.id, name = e.target.n.value; if (!name.trim()) return;
  act(() => id ? api('/api/members/' + id, 'PATCH', { name }) : api('/api/members', 'POST', { name }), 'Saved'); });
load().catch(e => toast(e.message));
