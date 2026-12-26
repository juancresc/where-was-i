'use strict';
/* ---------- Bookmarks and notes ---------- */

const placeName = (n, doc = S) => doc.kind === 'epub' ? doc.titles.get(n) || `Section ${n}` : `Page ${n}`;
// Bookmarks on what is showing now: the page of a PDF, or the visible text of an EPUB.
function bookmarksHere() {
  const list = getDoc(S.id)?.bookmarks.filter(b => b.page === S.page) ?? [];
  if (S.kind !== 'epub' || !S.anchor || !list.length) return list;
  const start = S.anchor.fy, end = S.view.visibleEnd();
  return list.filter(b => b.fy >= start - 1e-9 && (b.fy < end || b.fy === start));
}
function toggleBookmark() {
  if (!S?.anchor) return;
  const { id, page, anchor } = S;
  const existing = bookmarksHere().map(b => b.id);
  if (existing.length) {
    updateDoc(id, d => { d.bookmarks = d.bookmarks.filter(b => !existing.includes(b.id)); });
    toast(`Bookmark removed: ${placeName(page)}.`);
  } else {
    const fy = anchor.page === page ? clamp(anchor.fy, 0, 1) : 0;
    const now = Date.now();
    if (updateDoc(id, d => d.bookmarks.push({ id: newId(), page, fy, label: '', created: now, updated: now })))
      toast(`Bookmarked: ${placeName(page)}.`);
  }
  updateChrome();
  renderPanel();
}
async function renameBookmark(b) {
  const id = S.id;
  const r = await ask({ title: `Name this bookmark (${placeName(b.page)})`, value: b.label });
  if (r.action !== 'ok') return;
  updateDoc(id, d => { const x = d.bookmarks.find(x => x.id === b.id); if (x) { x.label = r.value.trim(); x.updated = Date.now(); } });
  renderPanel();
}
function removeItem(kind, itemId) {
  updateDoc(S.id, d => { d[kind] = d[kind].filter(x => x.id !== itemId); });
  refreshItems();
}
function refreshItems() {
  if (!S) return;
  updateChrome();
  renderPanel();
  if (S.kind === 'epub') {
    S.view?.setNotes(notesOn(S, S.page), getDoc(S.id).highlights.filter(x => x.page === S.page));
  }
  for (const [n, v] of views) drawPins(n, v);
}

function selectedQuote() {
  if (S?.kind === 'epub') return S.view?.selection() ?? null;
  const sel = getSelection();
  if (!S || !sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const start = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const pageEl = start?.closest('.textLayer')?.parentElement;
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  const rects = [...range.getClientRects()].filter(r => r.width && r.height);
  if (!pageEl || !text || !rects.length) return null;
  return { page: +pageEl.dataset.page, text, first: rects[0], last: rects.at(-1), box: pageEl.getBoundingClientRect() };
}

/* Highlights. A PDF keeps rectangles in PDF units, an EPUB the start and end as fractions of the section's text. */
const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink'];
function setHighlighter(on) {
  if (on) setPlacing(false);
  highlighting = on;
  document.body.classList.toggle('highlighting', on);
  $('btn-highlight').setAttribute('aria-pressed', on);
}
// The button and the H key: highlight what is selected or, with nothing selected, turn the highlighter on or off.
function useHighlighter() {
  if (selectedQuote()) return addHighlight();
  setHighlighter(!highlighting);
}
function showHighlightColor() {
  $('btn-highlight').dataset.color = $('selection-highlight').dataset.color = settings.highlight;
  document.querySelectorAll('#highlight-menu button').forEach(b => b.setAttribute('aria-pressed', b.dataset.color === settings.highlight));
}
function pickHighlightColor(color) {
  settings.highlight = color;
  saveSettings();
  showHighlightColor();
  $('highlight-menu').hidePopover();
  if (selectedQuote()) addHighlight(); else setHighlighter(true);
}
async function addHighlight() {
  if (!S) return;
  const doc = S, q = selectedQuote(), now = Date.now();
  if (!q) return;
  const found = doc.kind === 'epub' ? [{ page: q.page, at: [0, q.fraction], end: q.end, quote: q.text }] : await selectedAreas(doc);
  $('selection-menu').hidden = true;
  if (!found.length) return;
  updateDoc(doc.id, d => d.highlights.push(...found.map(h => ({ ...h, id: newId(), color: settings.highlight, quote: h.quote.slice(0, 2000), created: now, updated: now }))));
  getSelection().removeAllRanges();
  if (doc !== S) return;
  S.view?.clearSelection();
  refreshItems();
}
// The selected text of a PDF as one set of rectangles per page.
async function selectedAreas(doc) {
  const range = getSelection().getRangeAt(0), pages = new Map();
  for (const [n, v] of views) {
    const layer = v.el.querySelector('.textLayer');
    if (!layer || !range.intersectsNode(layer)) continue;
    const box = v.el.getBoundingClientRect(), rects = [], words = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node)) continue;
      const part = document.createRange();
      part.setStart(node, node === range.startContainer ? range.startOffset : 0);
      part.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
      if (!part.toString().trim()) continue;
      words.push(part.toString());
      for (const r of part.getClientRects()) if (r.width && r.height) addArea(rects, r);
    }
    if (rects.length) pages.set(n, { quote: words.join(' ').replace(/\s+/g, ' ').trim(), rects: rects.map(r => [(r.left - box.left) / box.width, (r.top - box.top) / box.height, (r.right - box.left) / box.width, (r.bottom - box.top) / box.height]) });
  }
  return Promise.all([...pages].map(async ([page, { quote, rects }]) => {
    const proxy = await doc.pdf.getPage(page);
    const vp = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + doc.rotation) % 360 });
    const point = (x, y) => vp.convertToPdfPoint(x * vp.width, y * vp.height);
    return { page, at: point(rects[0][0], rects[0][1]), rects: rects.map(([a, b, c, d]) => [...point(a, b), ...point(c, d)]), quote };
  }));
}
// Joins pieces of the same line, so they don't overlap and look darker.
function addArea(rects, { left, top, right, bottom }) {
  const last = rects.at(-1), height = bottom - top;
  if (last && Math.min(bottom, last.bottom) - Math.max(top, last.top) > height / 2 && left <= last.right + height && right >= last.left - height) {
    last.left = Math.min(last.left, left); last.top = Math.min(last.top, top);
    last.right = Math.max(last.right, right); last.bottom = Math.max(last.bottom, bottom);
  } else rects.push({ left, top, right, bottom });
}
function highlightAt(e) {
  if (S?.kind === 'epub') return S.view?.highlightAt(e) ?? null;
  if (!S || !e.target.closest?.('#pages')) return null;
  const mark = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList.contains('highlight'));
  return mark ? { id: mark.dataset.id, right: e.clientX, bottom: e.clientY } : null;
}

// The button and the N key: a note on the selected text or, with nothing selected, wherever the next click lands.
function useNote() {
  if (selectedQuote()) return addNote();
  setPlacing(!placing);
  if (placing) toast('Click where you want the note. Press Esc to cancel.');
}
function setPlacing(on) {
  if (on) setHighlighter(false);
  placing = on;
  document.body.classList.toggle('placing', on);
  $('btn-note').setAttribute('aria-pressed', on);
  S?.view?.setPlacing(on);
}
// Runs before links and pins get the click.
async function placeNote(e) {
  if (!placing || !S) return;
  e.preventDefault();
  e.stopPropagation();
  const doc = S, quoted = selectedQuote(), pageEl = e.target.closest?.('.page');
  if (!quoted && doc.kind === 'pdf' && !pageEl) return; // between pages
  setPlacing(false);
  $('toast').hidden = true;
  if (quoted) return addNote();
  let page = doc.page, at;
  if (doc.kind === 'epub') at = doc.view.spotAt(e.clientX, e.clientY);
  else {
    const { left, top, width, height } = pageEl.getBoundingClientRect(), { clientX: x, clientY: y } = e;
    page = +pageEl.dataset.page;
    at = await pdfPoint(doc, page, (x - left) / width, (y - top) / height);
    if (doc !== S) return;
  }
  const now = Date.now();
  editSticky({ id: newId(), page, at, placed: true, quote: '', text: '', created: now, updated: now });
}
// Fractions of a page as shown to PDF units, so what is stored stays put through zoom and rotation.
async function pdfPoint(doc, page, fx, fy) {
  const proxy = await doc.pdf.getPage(page);
  const vp = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + doc.rotation) % 360 });
  return vp.convertToPdfPoint(fx * vp.width, fy * vp.height);
}
async function addNote() {
  if (!S) return;
  const doc = S, q = selectedQuote();
  const page = q ? q.page : S.page;
  $('selection-menu').hidden = true;
  if (doc.kind === 'epub') return saveNote(doc, page, [0, q ? q.fraction : S.anchor?.fy ?? 0], q);
  const fx = q ? (q.first.left - q.box.left) / q.box.width : 0.95;
  const fy = q ? (q.first.top + q.first.height / 2 - q.box.top) / q.box.height
    : S.anchor.page === page ? clamp(S.anchor.fy + 60 / S.rects[page - 1].h, 0.04, 0.96) : 0.04;
  await saveNote(doc, page, await pdfPoint(doc, page, fx, fy), q);
}
async function saveNote(doc, page, at, q) {
  const r = await ask({ title: `New note: ${placeName(page)}`, type: 'note', quote: q?.text.slice(0, 2000) });
  if (r.action !== 'ok' || !(r.value.trim() || q)) return;
  const now = Date.now();
  updateDoc(doc.id, d => d.notes.push({ id: newId(), page, at, quote: q?.text.slice(0, 2000) || '', text: r.value.trim(), created: now, updated: now }));
  getSelection().removeAllRanges();
  if (doc !== S) return;
  S.view?.clearSelection();
  settings.tab = 'notes';
  saveSettings();
  refreshItems();
}
async function showNote(note) {
  const doc = S, { fy } = await fractionOf(doc, note.page, note.at);
  if (doc === S) goTo(note.page, clamp(fy, 0, 1));
}
async function editNote(note) {
  if (note.placed) { await showNote(note); editSticky(note); return; }
  const id = S.id;
  const r = await ask({ title: `Note: ${placeName(note.page)}`, type: 'note', value: note.text, quote: note.quote, canDelete: true });
  if (r.action === 'delete') updateDoc(id, d => { d.notes = d.notes.filter(x => x.id !== note.id); });
  else if (r.action === 'ok') updateDoc(id, d => { const x = d.notes.find(x => x.id === note.id); if (x) { x.text = r.value.trim(); x.updated = Date.now(); } });
  else return;
  refreshItems();
}

/* Sticky notes: notes placed on the page. Click to write, drag to move. */
let editing = null; // { docId, note, caret } while one is being written; a new one is saved once it has text

// The notes on a page or section, with the one being written even if it is still empty.
function notesOn(doc, page) {
  const notes = getDoc(doc.id)?.notes ?? [], mine = editing?.docId === doc.id && !notes.some(x => x.id === editing.note.id);
  return (mine ? [...notes, editing.note] : notes).filter(x => x.page === page);
}
function editSticky(note) {
  editing = { docId: S.id, note, caret: note.text.length };
  refreshItems();
}
function writeSticky(docId, note, text) {
  note.text = text;
  updateDoc(docId, d => {
    const at = d.notes.findIndex(x => x.id === note.id), saved = { ...note, updated: Date.now() };
    if (!text.trim()) { if (at >= 0) d.notes.splice(at, 1); }
    else if (at >= 0) d.notes[at] = saved;
    else d.notes.push(saved);
  });
}
function makeSticky(note, page, onDrop) {
  const docId = S.id, node = page.createElement('div'), field = page.createElement('textarea'), remove = page.createElement('button');
  field.value = note.text;
  field.placeholder = 'Write a note…';
  field.dataset.note = note.id;
  field.setAttribute('aria-label', 'Sticky note');
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Delete note');
  node.append(field, remove);

  // Every key is saved, so nothing is lost if the page scrolls away or the window closes.
  field.oninput = () => { editing.caret = field.selectionStart; writeSticky(docId, note, field.value); };
  field.onkeyup = field.onmouseup = () => { if (editing?.note.id === note.id) editing.caret = field.selectionStart; };
  field.onfocus = () => { if (editing?.note.id !== note.id) editing = { docId, note, caret: field.value.length }; else editing.note = note; };
  field.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); field.blur(); focusReader(); } };
  // Redrawing the page replaces the field and focuses the new one, which is not the end of writing.
  field.onblur = () => setTimeout(() => {
    if (editing?.note.id !== note.id) return;
    const frame = page === document ? null : page.defaultView?.frameElement;
    if (page.activeElement?.dataset.note === note.id && (page === document || frame && document.activeElement === frame)) return;
    editing = null;
    refreshItems();
  });
  remove.onclick = () => { writeSticky(docId, note, ''); editing = null; refreshItems(); };

  let from = null, moved = false;
  const writing = e => e.target === field; // the field takes the pointer only while it has focus
  node.ondragstart = e => e.preventDefault(); // the browser's own dragging would cancel ours
  node.onmousedown = e => { if (!writing(e)) e.preventDefault(); };
  node.onpointerdown = e => {
    if (e.button || writing(e) || e.target === remove) return;
    from = [e.clientX, e.clientY];
    moved = false;
    node.setPointerCapture(e.pointerId);
  };
  node.onpointermove = e => {
    if (!from) return;
    const dx = e.clientX - from[0], dy = e.clientY - from[1];
    if (!moved && Math.hypot(dx, dy) < 4) return; // still a click
    moved = true;
    node.style.translate = `${dx}px ${dy}px`;
  };
  node.onpointerup = () => {
    if (!from) return;
    from = null;
    if (moved) {
      const { left, top } = node.getBoundingClientRect();
      node.style.pointerEvents = 'none'; // so the drop finds what is underneath
      onDrop(left, top);
    } else {
      page.defaultView.focus();
      field.focus();
    }
  };
  node.onpointercancel = () => { from = null; node.style.translate = ''; };
  return node;
}
// Puts the cursor back in the note being written, after its page was drawn.
function resumeSticky(root) {
  const field = editing && root.querySelector(`[data-note="${editing.note.id}"]`);
  if (!field) return;
  const { caret } = editing;
  field.ownerDocument.defaultView.focus();
  field.focus({ preventScroll: true });
  field.setSelectionRange(caret, caret);
}
function moveNote(note, page, at) {
  Object.assign(note, { page, at });
  if (editing?.note.id === note.id) Object.assign(editing.note, { page, at });
  updateDoc(S.id, d => { const x = d.notes.find(x => x.id === note.id); if (x) Object.assign(x, { page, at, updated: Date.now() }); });
  refreshItems();
}
// It lands on the page under its corner, or stays on its own page if that is outside every page.
async function dropOnPdf(doc, note, n, x, y) {
  const boxes = [...views].map(([page, v]) => ({ page, box: v.el.getBoundingClientRect() }));
  const { page, box } = boxes.find(({ box: b }) => x >= b.left && x < b.right && y >= b.top && y < b.bottom) ?? boxes.find(b => b.page === n);
  const at = await pdfPoint(doc, page, clamp((x - box.left) / box.width, 0, 1), clamp((y - box.top) / box.height, 0, 1));
  if (doc === S) moveNote(note, page, at);
}
async function drawPins(n, v) {
  const doc = S;
  const page = await doc.pdf.getPage(n);
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + doc.rotation) % 360 });
  const marks = (getDoc(doc.id)?.highlights ?? []).filter(x => x.page === n && x.rects).flatMap(h => h.rects.map(r => {
    const [x1, y1] = vp.convertToViewportPoint(r[0], r[1]), [x2, y2] = vp.convertToViewportPoint(r[2], r[3]);
    const mark = el('div', { className: 'highlight' });
    mark.dataset.id = h.id;
    mark.dataset.color = h.color;
    Object.assign(mark.style, {
      left: 100 * Math.min(x1, x2) / vp.width + '%', top: 100 * Math.min(y1, y2) / vp.height + '%',
      width: 100 * Math.abs(x2 - x1) / vp.width + '%', height: 100 * Math.abs(y2 - y1) / vp.height + '%',
    });
    return mark;
  }));
  const pins = await Promise.all(notesOn(doc, n).map(async note => {
    const { fx, fy } = await fractionOf(doc, n, note.at);
    if (note.placed) {
      const sticky = makeSticky(note, document, (x, y) => dropOnPdf(doc, note, n, x, y));
      sticky.className = 'sticky';
      sticky.style.left = `max(0px, min(${fx * 100}%, 100% - 190px))`; // keeps it on the page
      sticky.style.top = clamp(fy, 0, 0.97) * 100 + '%';
      return sticky;
    }
    const pin = el('button', { className: 'pin', title: note.text || note.quote, onclick: () => editNote(note) }, icon('note'));
    pin.setAttribute('aria-label', 'Open note');
    pin.style.top = clamp(fy, 0.01, 0.99) * 100 + '%';
    return pin;
  }));
  if (doc !== S) return;
  v.el.querySelectorAll('.pin, .sticky, .highlight').forEach(p => p.remove());
  v.el.append(...marks, ...pins);
  resumeSticky(v.el);
}
