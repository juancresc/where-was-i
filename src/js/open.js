'use strict';
/* ---------- Opening ---------- */

// Opens files in tabs of their own and shows the first one that works.
async function openFiles(list) {
  const chosen = [...list];
  if (!chosen.length) return;
  const token = ++openToken, problems = [];
  let shown = false;
  pending = null;
  loading('Opening…');
  for (const file of chosen) {
    try {
      const tab = await openFile(file);
      if (!shown && token === openToken) { shown = true; await showTab(tab); }
    } catch (err) { if (err.code !== 'cancelled') problems.push(openProblem(err, file.name)); }
  }
  if (!shown && token === openToken) {
    loading();
    if (!current && tabs.length) showTab(tabs[0]); // this interrupted another tab that was loading
  }
  if (problems.length) toast(problems.join(' '));
}
async function openFile(file) {
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch (err) { throw Object.assign(err, { code: 'unreadable' }); }
  const id = hashBytes(bytes);
  const tab = tabFor(id) ?? addTab({ id, name: file.name });
  try { tab.name = (await getBook(id, { bytes, name: file.name })).name; }
  catch (err) { closeTab(tab); throw err; }
  tabsChanged();
  return tab;
}
function openRecent(id, e) {
  const doc = getDoc(id);
  if (!doc) return;
  const tab = tabFor(id) ?? addTab({ id, name: doc.name });
  if (!e || !wantsTab(e) || e.shiftKey || !(current || pending)) showTab(tab);
}

function openProblem(err, name) {
  if (!err.code) console.error(err);
  return {
    unreadable: `Could not read “${name}”.`,
    missing: `The saved copy of “${name}” is gone. Open the file again and your place and notes will come back.`,
    drm: `“${name}” is copy-protected (DRM), so it can only be read in the store’s own app.`,
    invalid: `“${name}” is not a valid PDF or EPUB, or it is damaged.`,
    engine: 'The PDF engine did not load. Check that the src folder is next to index.html and that your browser is up to date.',
  }[err.code] ?? `Could not open “${name}”.`;
}

/* ---------- Loading a book, from a file or from the saved copy ---------- */

async function loadBook(id, source) {
  let bytes = source?.bytes;
  const name = source?.name ?? getDoc(id)?.name ?? '';
  if (!source) {
    let saved = null;
    try { saved = await files('readonly', s => s.get(id)); } catch (err) { console.warn(err); }
    if (!saved) throw Object.assign(new Error('No saved copy'), { code: 'missing' });
    bytes = new Uint8Array(await saved.arrayBuffer());
  }
  const epub = Epub.isZip(bytes), size = bytes.length;
  // PDF.js takes ownership of the bytes, so copy them first.
  const copy = source ? new Blob([bytes], { type: epub ? 'application/epub+zip' : 'application/pdf' }) : null;
  const book = { id, size, ...await (epub ? loadEpub(bytes, name) : loadPdf(bytes, name)) };
  rememberBook(book);
  if (copy) keepFile(copy, id);
  return book;
}
async function loadEpub(bytes, name) {
  const book = await Epub.parse(bytes);
  return {
    kind: 'epub', name: book.title || name, book, sizes: book.sections.map(p => book.zip.size(p)),
    count: book.sections.length, titles: book.titles, outline: book.toc,
  };
}
async function loadPdf(bytes, name) {
  try { await loadPdfEngine(); } catch (err) { console.error(err); throw Object.assign(err, { code: 'engine' }); }
  // Progress is shown only if the reader is already waiting for something.
  const waiting = () => !$('loading').hidden;
  let cancelled = false, task;
  const port = await startWorker();
  try {
    task = pdfjs.getDocument({
      data: bytes, worker: port ? new pdfjs.PDFWorker({ port }) : null, BinaryDataFactory: LocalAssets, useWorkerFetch: false,
      cMapUrl: 'cmaps/', standardFontDataUrl: 'fonts/', wasmUrl: 'wasm/',
    });
    task.onPassword = async (submit, reason) => {
      const wasWaiting = waiting();
      loading();
      const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
      const answer = await ask({ title: wrong ? `Wrong password for “${name}”, try again` : `“${name}” needs a password`, type: 'password', ok: 'Open' });
      if (answer.action === 'ok') { if (wasWaiting) loading('Opening…'); submit(answer.value); }
      else { cancelled = true; destroyTask(task, port); }
    };
    const pdf = await task.promise;

    // Every page size is needed up front, so the saved position lands exactly.
    const sizes = [];
    for (let start = 1; start <= pdf.numPages; start += 100) {
      const count = Math.min(100, pdf.numPages - start + 1);
      const batch = await Promise.all(Array.from({ length: count }, (_, i) => pdf.getPage(start + i)));
      for (const p of batch) { const v = p.getViewport({ scale: 1 }); sizes.push({ w: v.width, h: v.height }); }
      if (pdf.numPages > 500 && waiting()) loading(`Reading pages… ${sizes.length} / ${pdf.numPages}`);
    }
    return { kind: 'pdf', name, pdf, task, port, sizes, count: pdf.numPages, outline: undefined };
  } catch (err) {
    if (cancelled) throw Object.assign(new Error('Cancelled'), { code: 'cancelled' });
    destroyTask(task, port);
    throw err?.name === 'InvalidPDFException' ? Object.assign(new Error(err.message), { code: 'invalid' }) : err;
  }
}
function freeBook(book) {
  if (book.kind === 'epub') book.book.destroy(); else destroyTask(book.task, book.port);
}
function rememberBook({ id, name, size, kind, count }) {
  updateDoc(id, d => Object.assign(d, { name, size, kind, pages: count, openedAt: Date.now(), hidden: false }));
}
async function keepFile(blob, id) {
  navigator.storage?.persist?.().catch(() => {});
  try { await files('readwrite', s => s.put(blob, id)); }
  catch (err) { console.warn(err); toast('There was no room to keep a copy of this file. Your place and notes are saved, but you will need to open it yourself next time.'); }
}

/* ---------- Showing a loaded book in the current tab ---------- */

function showBook(book, pos, keepHome) {
  const { id, name, kind, count } = book, epub = kind === 'epub';
  const page = clamp(pos.page ?? 1, 1, count);
  S = epub ? { ...book, zoom: Number(pos.zoom) || 1, rotation: 0, page, anchor: null }
    : { ...book, rects: [], rows: [], scale: 1, zoom: pos.zoom ?? 'width', rotation: pos.rotation ?? 0, page, pin: null, anchor: null };
  S.loaded = book;
  rememberBook(book);
  store.set('last', id);
  document.title = `${name} · Where Was I?`;
  $('doc-name').textContent = $('doc-name').title = name;
  $('page-count').textContent = count;
  // Room for the longest text it will show, so the toolbar never rewraps, and moves the book, while scrolling.
  $('page-count').style.minWidth = (epub ? `${count} · 100%` : String(count)).length + 'ch';
  document.body.classList.remove('no-doc');
  document.body.classList.toggle('is-epub', epub);
  for (const o of $('zoom').options) if (o.value === 'width' || o.value === 'page') o.hidden = o.disabled = epub;
  $('page-input').setAttribute('aria-label', epub ? 'Section number' : 'Page number');
  $('page-input').title = epub ? 'Section of the book' : '';
  showHome(keepHome);
  loading();
  if (epub) showEpub(pos, keepHome); else showPdf(pos, keepHome);
}
async function showEpub(pos, keepHome) {
  const doc = S;
  const view = doc.view = Epub.createView($('book'), doc.book, {
    notesFor: n => notesOn(doc, n),
    highlightsFor: n => getDoc(doc.id)?.highlights.filter(x => x.page === n) ?? [],
    onMove(page, fy) { if (S !== doc) return; S.page = page; S.anchor = { page, fx: 0, fy }; updateChrome(); savePositionSoon(); },
    onScroll() { $('selection-menu').hidden = true; },
    onNext: () => step(1),
    onNote: editNote,
    onLink: followLink,
    onPlace: placeNote,
    makeSticky, resumeSticky, onMoveNote: moveNote,
    onKey, onWheel: onEpubWheel, onPointerUp, wireDrop, wireSwipe,
  });
  view.setStyle({ theme: settings.theme, layout: settings.layout, zoom: doc.zoom });
  updateZoomLabel();
  renderPanel();
  try { await view.show(doc.page, (pos.jump ? pos.fy : pos.anchor?.fy) ?? 0); }
  catch (err) {
    console.error(err);
    if (S === doc) toast('Could not show that part of the book.');
    return;
  }
  if (S !== doc) return;
  markStart();
  updateChrome();
  if (!keepHome) view.focus();
}
function showPdf(pos, keepHome) {
  if (pos.jump) {
    relayout({ page: S.page, fx: 0.5, fy: 0 });
    goTo(S.page, pos.fy);
  } else {
    const at = pos.anchor ?? { page: S.page, fx: 0.5, fy: -PAD / 1000 };
    relayout({ ...at, page: clamp(at.page, 1, S.count) });
    if (pos.page) setPin(clamp(pos.page, 1, S.count));
  }
  markStart();
  updateChrome();
  renderPanel();
  if (!S.outline) loadOutline(S);
  if (!keepHome) viewer.focus({ preventScroll: true });
}
