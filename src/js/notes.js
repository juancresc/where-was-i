'use strict';
/* ---------- Bookmarks and notes ---------- */

const placeName = n => S.kind === 'epub' ? S.titles.get(n) || `Section ${n}` : `Page ${n}`;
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
  if (S.kind === 'epub') S.view?.setNotes(getDoc(S.id).notes.filter(x => x.page === S.page));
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
async function addNote() {
  if (!S) return;
  const doc = S, q = selectedQuote();
  const page = q ? q.page : S.page;
  $('quote-btn').hidden = true;
  if (doc.kind === 'epub') return saveNote(doc, page, [0, q ? q.fraction : S.anchor?.fy ?? 0], q);
  const fx = q ? (q.first.left - q.box.left) / q.box.width : 0.95;
  const fy = q ? (q.first.top + q.first.height / 2 - q.box.top) / q.box.height
    : S.anchor.page === page ? clamp(S.anchor.fy + 60 / S.rects[page - 1].h, 0.04, 0.96) : 0.04;
  // Stored in PDF units, so the marker stays put through zoom and rotation.
  const proxy = await doc.pdf.getPage(page);
  const vp = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + doc.rotation) % 360 });
  await saveNote(doc, page, vp.convertToPdfPoint(fx * vp.width, fy * vp.height), q);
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
async function editNote(note) {
  const id = S.id;
  const r = await ask({ title: `Note: ${placeName(note.page)}`, type: 'note', value: note.text, quote: note.quote, canDelete: true });
  if (r.action === 'delete') updateDoc(id, d => { d.notes = d.notes.filter(x => x.id !== note.id); });
  else if (r.action === 'ok') updateDoc(id, d => { const x = d.notes.find(x => x.id === note.id); if (x) { x.text = r.value.trim(); x.updated = Date.now(); } });
  else return;
  refreshItems();
}
async function drawPins(n, v) {
  const doc = S;
  const notes = getDoc(doc.id)?.notes.filter(x => x.page === n) ?? [];
  const pins = await Promise.all(notes.map(async note => {
    const { fy } = await fractionOf(doc, n, note.at);
    const pin = el('button', { className: 'pin', title: note.text || note.quote, onclick: () => editNote(note) }, icon('note'));
    pin.setAttribute('aria-label', 'Open note');
    pin.style.top = clamp(fy, 0.01, 0.99) * 100 + '%';
    return pin;
  }));
  if (doc !== S) return;
  v.el.querySelectorAll('.pin').forEach(p => p.remove());
  v.el.append(...pins);
}
