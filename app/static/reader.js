const PDF_MODULE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const LEGACY_COLORS = { gold:'#d99b22', plum:'#883d65', blue:'#2e5794', green:'#357453', ink:'#302821' };
const PALETTE = {
  Lemon:'#f0d441', Gold:'#d99b22', Peach:'#ee935e', Vermilion:'#c94a39', Rose:'#c75883', Plum:'#883d65',
  Lilac:'#ad8fdb', Violet:'#6341a5', Sky:'#65b6db', Blue:'#2e5794', Teal:'#237c84', Mint:'#75cfa0',
  Green:'#357453', Olive:'#7f8738', Walnut:'#825739', Stone:'#a89f97', Slate:'#5d6670', Ink:'#302821',
};
const COLOR_PATTERN = /^#[0-9a-f]{6}$/;
const COLOR_MEMORY = 'bookclub.reader.colors.v1';
const RECENT_COLORS = 'bookclub.reader.recents.v1';
const picker = $('color-picker');
const colorPanel = picker.querySelector('.color-panel');
function readPreference(key, fallback) {
  try { return JSON.parse(store.get(key)) ?? fallback; } catch { return fallback; }
}
const remembered = readPreference(COLOR_MEMORY, {});
const brushColors = {
  highlight:COLOR_PATTERN.test(remembered?.highlight) ? remembered.highlight : LEGACY_COLORS.gold,
  writing:COLOR_PATTERN.test(remembered?.writing) ? remembered.writing : LEGACY_COLORS.plum,
};
const recentPreference = readPreference(RECENT_COLORS, []);
let recentColors = Array.isArray(recentPreference)
  ? recentPreference.filter(color => COLOR_PATTERN.test(color)).slice(0, 6) : [];

function colorFamily() {
  return tool === 'marker' || tool === 'select' ? 'highlight' : 'writing';
}

function paintColorControls() {
  const color = brushColors[colorFamily()];
  $('mark-color').value = color;
  $('color-hex').value = $('selected-hex').textContent = color.toUpperCase();
  $('color-hex').setCustomValidity('');
  $('color-chip').style.setProperty('--swatch', color);
  for (const swatch of picker.querySelectorAll('[data-color]')) swatch.setAttribute('aria-pressed', swatch.dataset.color === color);
}

function fillColorGrid(grid, entries) {
  grid.replaceChildren(...entries.map(([name, color]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'color-swatch';
    button.title = name + ' ' + color.toUpperCase();
    button.setAttribute('aria-label', button.title);
    button.dataset.color = color;
    button.style.setProperty('--swatch', color);
    return button;
  }));
}

function renderRecents() {
  $('recent-colors').hidden = !recentColors.length;
  fillColorGrid($('color-recents'), recentColors.map(color => ['Recent', color]));
}

function rememberColor(color) {
  brushColors[colorFamily()] = color;
  recentColors = [color, ...recentColors.filter(item => item !== color)].slice(0, 6);
  store.set(COLOR_MEMORY, JSON.stringify(brushColors));
  store.set(RECENT_COLORS, JSON.stringify(recentColors));
  renderRecents();
  paintColorControls();
}

function alignColorPanel() {
  colorPanel.style.transform = '';
  const bounds = colorPanel.getBoundingClientRect();
  if (bounds.right > innerWidth - 12) colorPanel.style.transform = 'translateX(' + (innerWidth - 12 - bounds.right) + 'px)';
}

const bookId = Number(location.pathname.split('/').pop());
const sheet = $('pdf-sheet'), overlay = $('pdf-marks'), canvas = $('pdf-canvas');
const textLayer = $('pdf-text'), saved = $('saved-marks'), draftLayer = $('draft-mark');
const pageRoute = id => '/api/reader/documents/' + id;
const tools = $('markup-tools');
const dialog = $('note-dialog');
const clamp = value => Math.max(0, Math.min(1, value));
let pdfJs, documentTask, pdf, documentId, page = 1, viewport, base;
let renderTask, textTask, rendering = 0, markRequest = 0;
let selection, draft, pendingNote, activeMark, marks = [], undo = [], redo = [];
let tool = 'select', markVersion = '', replyMark;

async function loadPdfLibrary() {
  if (!pdfJs) {
    pdfJs = await import(PDF_MODULE + 'pdf.min.mjs');
    pdfJs.GlobalWorkerOptions.workerSrc = PDF_MODULE + 'pdf.worker.min.mjs';
  }
  return pdfJs;
}

function notify(error) { toast(error.message); }

async function upload(file) {
  if (!file) return;
  if (!me) return toast('Set up your club before uploading a PDF.');
  if (file.size > 40 * 1024 * 1024) return toast('PDFs can be up to 40 MB.');
  const button = $('upload');
  button.disabled = true;
  button.querySelector('span').textContent = 'Checking PDF…';
  try {
    const library = await loadPdfLibrary();
    const task = library.getDocument({ data:await file.arrayBuffer(), isEvalSupported:false });
    try { await task.promise; } finally { await task.destroy(); }
    button.querySelector('span').textContent = 'Uploading…';
    const url = '/api/reader/books/' + bookId + '/documents?name=' + encodeURIComponent(file.name.slice(0, 200));
    const response = await fetch(url, { method:'POST', headers:{ 'Content-Type':'application/pdf' }, body:file });
    if (!response.ok) throw new Error((await response.json()).detail || 'Could not upload this PDF.');
    const document = await response.json();
    await listDocuments(document.id);
  } catch (error) {
    notify(error);
  } finally {
    button.disabled = false;
    button.querySelector('span').textContent = 'Upload PDF';
    $('pdf-file').value = '';
  }
}

async function listDocuments(preferred) {
  const data = await api('/api/reader/books/' + bookId);
  $('reader-title').textContent = data.book.title;
  window.document.title = data.book.title + ' · PDF reader';
  const select = $('documents');
  select.replaceChildren(...data.documents.map(file => new Option(file.name, file.id)));
  select.hidden = !data.documents.length;
  if (data.documents.length) {
    select.value = preferred || data.documents.at(-1).id;
    await openDocument(Number(select.value));
  } else {
    $('reader-status').textContent = 'Upload a PDF to start reading and annotating together.';
  }
}

async function openDocument(id) {
  const previous = documentTask;
  documentTask = null;
  documentId = id;
  pdf = null;
  page = 1;
  activeMark = undefined;
  updateUndo();
  clearSelection();
  cancelStroke();
  rendering++;
  renderTask?.cancel();
  textTask?.cancel();
  $('reader-tools').hidden = $('reader-notes').hidden = sheet.hidden = true;
  $('reader-status').hidden = false;
  $('reader-status').textContent = 'Opening PDF…';
  let task;
  try {
    if (previous) await previous.destroy();
    const library = await loadPdfLibrary();
    if (documentId !== id) return;
    task = library.getDocument({ url:pageRoute(id) + '/pdf', isEvalSupported:false });
    documentTask = task;
    const result = await task.promise;
    if (documentTask !== task) return;
    pdf = result;
    $('reader-tools').hidden = $('reader-notes').hidden = false;
    await renderPage();
  } catch (error) {
    if (documentId !== id || (task && task !== documentTask)) return;
    $('reader-status').textContent = 'Could not open this PDF. ' + error.message;
  }
}

async function renderPage() {
  if (!pdf) return;
  const ticket = ++rendering;
  clearSelection();
  cancelStroke();
  const previous = renderTask;
  previous?.cancel();
  textTask?.cancel();
  sheet.inert = true;
  const currentPage = page;
  try {
    const pageData = await pdf.getPage(currentPage);
    if (previous) await previous.promise.catch(() => {});
    if (ticket !== rendering) return;
    base = pageData.getViewport({ scale:1 });
    const zoom = $('zoom').value;
    const area = $('page-area');
    const padding = parseFloat(getComputedStyle(area).paddingInlineStart) + parseFloat(getComputedStyle(area).paddingInlineEnd);
    const scale = zoom === 'fit' ? Math.max(0.25, (area.clientWidth - padding - 2) / base.width) : Number(zoom);
    viewport = pageData.getViewport({ scale });
    const pixelRatio = Math.min(devicePixelRatio || 1, Math.sqrt(16000000 / (viewport.width * viewport.height)));
    sheet.style.width = viewport.width + 'px';
    sheet.style.height = viewport.height + 'px';
    textLayer.style.setProperty('--scale-factor', scale);
    textLayer.replaceChildren();
    canvas.width = Math.max(1, Math.round(viewport.width * pixelRatio));
    canvas.height = Math.max(1, Math.round(viewport.height * pixelRatio));
    overlay.setAttribute('viewBox', '0 0 ' + base.width + ' ' + base.height);
    $('page-number').value = currentPage;
    $('page-number').max = pdf.numPages;
    $('page-count').textContent = 'of ' + pdf.numPages;
    $('previous').disabled = currentPage <= 1;
    $('next').disabled = currentPage >= pdf.numPages;
    $('reader-status').hidden = true;
    sheet.hidden = false;
    renderTask = pageData.render({
      canvasContext:canvas.getContext('2d'), viewport,
      transform:[canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
    });
    textTask = new pdfJs.TextLayer({ textContentSource:pageData.streamTextContent(), container:textLayer, viewport });
    const annotations = refreshMarks(true);
    await Promise.all([renderTask.promise, textTask.render(), annotations]);
    if (ticket === rendering) sheet.inert = false;
  } catch (error) {
    if (ticket !== rendering) return;
    $('reader-status').hidden = false;
    $('reader-status').textContent = 'Could not display this page. ' + error.message;
  }
}

function navigate(number) {
  if (!pdf || !Number.isInteger(number)) {
    $('page-number').value = page;
    return;
  }
  const next = Math.min(pdf.numPages, Math.max(1, number));
  if (page === next) {
    $('page-number').value = page;
    return;
  }
  page = next;
  activeMark = undefined;
  saved.replaceChildren();
  $('page-notes').replaceChildren();
  $('page-area').scrollTop = 0;
  updateUndo();
  renderPage();
}

function renderNotes() {
  $('page-notes').replaceChildren();
  for (const mark of marks) {
    const details = window.document.createElement('details');
    details.className = 'mark-thread';
    details.dataset.thread = mark.id;
    details.open = activeMark === mark.id;
    const summary = window.document.createElement('summary');
    const author = member(mark.member_id)?.name || 'Former reader';
    const kind = { highlight:'Highlight', pin:'Comment', text:'Text', pen:'Pen stroke', marker:'Highlight stroke' }[mark.kind] || mark.kind;
    summary.textContent = author + ' · ' + kind;
    details.append(summary);
    details.addEventListener('toggle', () => {
      if (details.open) {
        activeMark = mark.id;
        for (const thread of $('page-notes').querySelectorAll('details')) if (thread !== details) thread.open = false;
        updateReplyForm();
      } else if (activeMark === mark.id) {
        activeMark = undefined;
        updateReplyForm();
      }
    });
    if (mark.quote) insertText(details, 'blockquote', mark.quote);
    if (mark.text) insertText(details, 'p', mark.text);
    for (const reply of mark.replies) {
      const item = window.document.createElement('div');
      item.className = 'mark-reply';
      insertText(item, 'strong', member(reply.member_id)?.name || 'Former reader');
      insertText(item, 'p', reply.text);
      details.append(item);
    }
    if (mark.member_id === me) {
      const remove = window.document.createElement('button');
      remove.className = 'link quiet';
      remove.textContent = 'Remove mark';
      remove.addEventListener('click', () => removeMark(mark.id).catch(notify));
      details.append(remove);
    }
    $('page-notes').append(details);
  }
  if (!marks.length) insertText($('page-notes'), 'p', 'No annotations on this page.');
  updateReplyForm();
}

function insertText(container, tag, text) {
  const element = window.document.createElement(tag);
  element.textContent = text;
  container.append(element);
}

function updateReplyForm() {
  if (replyMark !== activeMark) $('reply-text').value = '';
  replyMark = activeMark;
  $('reply-form').hidden = !activeMark || !me;
}

async function refreshMarks(force = false) {
  const id = documentId, currentPage = page, ticket = ++markRequest;
  const list = await api(pageRoute(id) + '/marks?page=' + currentPage);
  if (ticket !== markRequest || id !== documentId || currentPage !== page) return;
  const version = JSON.stringify(list);
  if (!force && version === markVersion) return;
  markVersion = version;
  marks = list;
  if (!marks.some(mark => mark.id === activeMark)) activeMark = undefined;
  saved.replaceChildren(...marks.map(shape));
  renderNotes();
}

function svg(tag, attributes) {
  const node = window.document.createElementNS(overlay.namespaceURI, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function shape(mark) {
  const group = svg('g', mark.id ? { 'data-mark-id':mark.id } : {});
  const color = COLOR_PATTERN.test(mark.color) ? mark.color : LEGACY_COLORS[mark.color] || LEGACY_COLORS.ink;
  const stroke = { stroke:color, 'stroke-width':mark.width, 'stroke-linecap':'round', 'stroke-linejoin':'round', fill:'none' };
  const points = mark.points.map(([x, y]) => [x * base.width, y * base.height]);
  if (mark.kind === 'highlight') {
    for (const [left, top, right, bottom] of mark.boxes) {
      group.append(svg('rect', {
        x:left * base.width, y:top * base.height,
        width:(right - left) * base.width, height:(bottom - top) * base.height,
        fill:color, opacity:0.34, rx:1,
      }));
    }
  } else if (mark.kind === 'pin' || mark.kind === 'text') {
    const [[x, y]] = points;
    if (mark.kind === 'pin') {
      group.classList.add('comment-pin');
      group.append(svg('circle', { cx:x, cy:y, r:7, fill:color, stroke:'#fff', 'stroke-width':1.5 }));
      const icon = svg('text', { x, y:y + 3, fill:'white', 'font-size':9, 'text-anchor':'middle' });
      icon.textContent = '•';
      group.append(icon);
    } else {
      const size = 10 + mark.width * 2;
      const text = svg('text', { x, y:y + size, fill:color, 'font-size':size, 'font-family':'system-ui, sans-serif' });
      for (const [index, line] of mark.text.split('\n').entries()) {
        const span = svg('tspan', { x, dy:index ? size * 1.2 : 0 });
        span.textContent = line || ' ';
        text.append(span);
      }
      group.append(text);
    }
  } else if (mark.kind === 'pen' || mark.kind === 'marker') {
    const path = points.map(([x, y], index) => (index ? 'L' : 'M') + x + ',' + y).join(' ');
    group.append(svg('path', { ...stroke, d:path, ...(mark.kind === 'marker' ? { opacity:0.35, 'stroke-width':mark.width * 3 } : {}) }));
  } else {
    const [[x1, y1], [x2, y2]] = points;
    const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x1 - x2), h = Math.abs(y1 - y2);
    if (mark.kind === 'line') group.append(svg('line', { ...stroke, x1, y1, x2, y2 }));
    if (mark.kind === 'rectangle') group.append(svg('rect', { ...stroke, x, y, width:w, height:h }));
    if (mark.kind === 'ellipse') group.append(svg('ellipse', { ...stroke, cx:x + w / 2, cy:y + h / 2, rx:w / 2, ry:h / 2 }));
  }
  return group;
}

function options(kind) {
  return { kind, color:brushColors[colorFamily()], width:Number($('mark-width').value), points:[] };
}

function locate(clientX, clientY) {
  const bounds = overlay.getBoundingClientRect();
  return [clamp((clientX - bounds.left) / bounds.width), clamp((clientY - bounds.top) / bounds.height)];
}

function setTool(value) {
  tool = value;
  paintColorControls();
  sheet.dataset.tool = value;
  for (const button of tools.querySelectorAll('[data-tool]')) button.setAttribute('aria-pressed', button.dataset.tool === value);
  cancelStroke();
  clearSelection();
}

function clearSelection() {
  const range = getSelection();
  if (range?.anchorNode && textLayer.contains(range.anchorNode)) range.removeAllRanges();
  selection = undefined;
  $('selection-tools').hidden = true;
}

function readSelection() {
  const range = getSelection();
  if (tool !== 'select' || !range || range.isCollapsed || !textLayer.contains(range.anchorNode) || !textLayer.contains(range.focusNode)) {
    selection = undefined;
    $('selection-tools').hidden = true;
    return;
  }
  const quote = range.toString().trim().slice(0, 4000);
  const boxes = [...range.getRangeAt(0).getClientRects()].flatMap(box => {
    if (box.width < 1 || box.height < 1) return [];
    const [x1, y1] = locate(box.left, box.top);
    const [x2, y2] = locate(box.right, box.bottom);
    return x2 > x1 && y2 > y1 ? [[x1, y1, x2, y2]] : [];
  }).slice(0, 300);
  selection = quote && boxes.length ? { quote, boxes } : undefined;
  $('selection-tools').hidden = !selection;
}

function noteDialog(data) {
  pendingNote = data;
  const typed = data.kind === 'text';
  $('dialog-title').textContent = typed ? 'Add text to the page' : 'Add a comment';
  $('note-label').textContent = typed ? 'Text' : 'Comment';
  $('dialog-quote').textContent = data.quote || '';
  $('dialog-quote').hidden = !data.quote;
  $('note-entry').value = '';
  dialog.showModal();
  $('note-entry').focus();
}

function matchesPage(item) {
  return item.documentId === documentId && item.page === page && item.member === me;
}

function updateUndo() {
  $('undo').disabled = !undo.some(matchesPage);
  $('redo').disabled = !redo.some(matchesPage);
}

async function saveMark(data, replay = false) {
  if (!me || !pdf) return toast('Choose a reader first.');
  const id = documentId, currentPage = page, author = me;
  const result = await api(pageRoute(id) + '/marks', 'POST', { ...data, page:currentPage, member_id:author });
  if (!replay) redo = redo.filter(item => item.documentId !== id || item.page !== currentPage || item.member !== author);
  undo.push({ id:result.id, documentId:id, page:currentPage, member:author, data });
  updateUndo();
  if (id === documentId && currentPage === page) {
    if (data.text) activeMark = result.id;
    await refreshMarks(true);
  }
}

async function removeMark(id) {
  await api('/api/reader/marks/' + id + '?me=' + me, 'DELETE');
  undo = undo.filter(item => item.id !== id);
  updateUndo();
  await refreshMarks(true);
}

function cancelStroke() {
  if (draft && overlay.hasPointerCapture(draft.pointer)) overlay.releasePointerCapture(draft.pointer);
  draft = undefined;
  draftLayer.replaceChildren();
}

function strokePoint(event) {
  const point = locate(event.clientX, event.clientY);
  if (draft.kind === 'pen' || draft.kind === 'marker') {
    if (draft.points.length >= 2000) return;
    const last = draft.points.at(-1);
    if (Math.hypot(last[0] - point[0], last[1] - point[1]) < 0.001) return;
    draft.points.push(point);
  } else {
    draft.points[1] = point;
  }
  if (draft.points.length >= 2) draftLayer.replaceChildren(shape(draft));
}

fillColorGrid($('color-presets'), Object.entries(PALETTE));
renderRecents();
paintColorControls();
picker.addEventListener('click', event => {
  const swatch = event.target.closest('[data-color]');
  if (swatch) {
    rememberColor(swatch.dataset.color);
    if (!swatch.isConnected) $('color-recents').querySelector('[data-color="' + swatch.dataset.color + '"]')?.focus();
  }
});
picker.addEventListener('toggle', () => { if (picker.open) alignColorPanel(); });
window.addEventListener('resize', () => { if (picker.open) alignColorPanel(); });
document.addEventListener('pointerdown', event => {
  if (picker.open && !picker.contains(event.target)) picker.open = false;
});
picker.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  picker.open = false;
  picker.querySelector('summary').focus();
});
$('mark-color').addEventListener('change', event => rememberColor(event.currentTarget.value));
$('color-hex').addEventListener('input', event => event.currentTarget.setCustomValidity(''));
$('custom-color').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('color-hex');
  const value = input.value.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(value)) {
    rememberColor('#' + [...value].map(digit => digit + digit).join(''));
  } else if (COLOR_PATTERN.test('#' + value)) {
    rememberColor('#' + value);
  } else {
    input.setCustomValidity('Enter a three- or six-digit hex color.');
    input.reportValidity();
  }
});
window.document.addEventListener('selectionchange', readSelection);
for (const id of ['add-highlight', 'comment-selection']) {
  $(id).addEventListener('pointerdown', event => event.preventDefault());
}
$('add-highlight').addEventListener('click', () => {
  if (!selection) return;
  const data = { ...options('highlight'), ...selection };
  clearSelection();
  saveMark(data).catch(notify);
});
$('comment-selection').addEventListener('click', () => {
  if (!selection) return;
  noteDialog({ ...options('highlight'), ...selection });
  clearSelection();
});
$('note-form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = $('note-entry').value.trim();
  if (!text || !pendingNote) return;
  const button = event.currentTarget.querySelector('button[type=submit], button:not([type])');
  button.disabled = true;
  try {
    await saveMark({ ...pendingNote, text });
    dialog.close();
  } catch (error) { notify(error); }
  finally { button.disabled = false; }
});
$('cancel-note').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { pendingNote = undefined; });

overlay.addEventListener('pointerdown', event => {
  if (sheet.inert || event.button !== 0 || draft) return;
  const id = Number(event.target.closest('[data-mark-id]')?.dataset.markId);
  if (tool === 'select') {
    if (id) {
      const thread = $('page-notes').querySelector('[data-thread="' + id + '"]');
      if (thread) {
        thread.open = true;
        thread.scrollIntoView({ block:'nearest' });
      }
    }
    return;
  }
  if (!me) return toast('Choose a reader first.');
  if (tool === 'erase') {
    if (id) removeMark(id).catch(notify);
    return;
  }
  const point = locate(event.clientX, event.clientY);
  if (tool === 'pin' || tool === 'text') {
    noteDialog({ ...options(tool), points:[point] });
    return;
  }
  draft = { ...options(tool), points:[point], pointer:event.pointerId };
  overlay.setPointerCapture(event.pointerId);
});
overlay.addEventListener('pointermove', event => {
  if (draft?.pointer === event.pointerId) strokePoint(event);
});
overlay.addEventListener('pointerup', event => {
  if (draft?.pointer !== event.pointerId) return;
  strokePoint(event);
  const { pointer, ...mark } = draft;
  cancelStroke();
  if (mark.points.length > 1) saveMark(mark).catch(notify);
});
overlay.addEventListener('pointercancel', cancelStroke);
overlay.addEventListener('lostpointercapture', cancelStroke);

$('reply-form').addEventListener('submit', async event => {
  event.preventDefault();
  const id = activeMark, text = $('reply-text').value.trim(), button = event.currentTarget.querySelector('button');
  if (!id || !text || !me) return;
  button.disabled = true;
  try {
    await api('/api/reader/marks/' + id + '/replies', 'POST', { text, member_id:me });
    $('reply-text').value = '';
    await refreshMarks(true);
  } catch (error) { notify(error); }
  finally { button.disabled = false; }
});
$('undo').addEventListener('click', async () => {
  const item = undo.findLast(matchesPage);
  if (!item) return;
  if (marks.find(mark => mark.id === item.id)?.replies.length) {
    return toast('This mark has replies. Open its thread to remove it.');
  }
  $('undo').disabled = true;
  try {
    await removeMark(item.id);
    redo.push(item);
  } catch (error) { notify(error); }
  finally { updateUndo(); }
});
$('redo').addEventListener('click', async () => {
  const item = redo.findLast(matchesPage);
  if (!item) return;
  $('redo').disabled = true;
  try {
    await saveMark(item.data, true);
    redo = redo.filter(entry => entry !== item);
  } catch (error) { notify(error); }
  finally { updateUndo(); }
});
tools.addEventListener('click', event => {
  const button = event.target.closest('[data-tool]');
  if (button) setTool(button.dataset.tool);
});
$('upload').addEventListener('click', () => $('pdf-file').click());
$('pdf-file').addEventListener('change', event => upload(event.currentTarget.files[0]));
$('documents').addEventListener('change', event => openDocument(Number(event.currentTarget.value)));
$('previous').addEventListener('click', () => navigate(page - 1));
$('next').addEventListener('click', () => navigate(page + 1));
$('page-number').addEventListener('change', event => navigate(event.currentTarget.valueAsNumber));
$('zoom').addEventListener('change', renderPage);
let resizeTimer;
window.addEventListener('resize', () => {
  if ($('zoom').value !== 'fit') return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderPage, 150);
});
setInterval(() => {
  if (pdf && !sheet.inert && !window.document.hidden && !draft && !dialog.open && !($('reply-form').contains(window.document.activeElement))) {
    refreshMarks().catch(() => {});
  }
}, 8000);

try {
  D = await fetchClub();
  readerSwitch(() => {
    updateUndo();
    renderNotes();
  });
  $('upload').disabled = !me;
  await listDocuments();
} catch (error) {
  $('reader-status').textContent = error.message;
}
