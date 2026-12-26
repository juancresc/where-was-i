'use strict';
/* ---------- Opening ---------- */

async function openFile(file) {
  if (!file) return;
  const token = ++openToken;
  loading('Opening…');
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch { if (token === openToken) { loading(); toast('Could not read that file.'); } return; }
  if (token !== openToken) return;
  await openBytes(bytes, file.name, hashBytes(bytes), token, true);
}

async function openRecent(id) {
  const doc = getDoc(id);
  if (!doc) return;
  const token = ++openToken;
  loading('Opening…');
  let blob = null;
  try { blob = await files('readonly', s => s.get(id)); } catch (err) { console.warn(err); }
  if (token !== openToken) return;
  if (!blob) {
    loading();
    showHome(true);
    toast(`The saved copy of “${doc.name}” is gone. Open the file again and your place and notes will come back.`);
    return;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (token !== openToken) return;
  await openBytes(bytes, doc.name, id, token, false);
}

// Shared by both formats once a book has loaded: remember it, name it, show it.
function activate(size) {
  const { id, name, kind, count } = S;
  updateDoc(id, d => Object.assign(d, { name, size, kind, pages: count, openedAt: Date.now(), hidden: false }));
  store.set('last', id);
  document.title = `${name} · Where Was I?`;
  $('doc-name').textContent = $('doc-name').title = name;
  $('page-count').textContent = count;
  document.body.classList.remove('no-doc');
  document.body.classList.toggle('is-epub', kind === 'epub');
  for (const o of $('zoom').options) if (o.value === 'width' || o.value === 'page') o.hidden = o.disabled = kind === 'epub';
  $('page-input').setAttribute('aria-label', kind === 'epub' ? 'Section number' : 'Page number');
  $('page-input').title = kind === 'epub' ? 'Section of the book' : '';
  showHome(false);
  loading();
  $('toast').hidden = true;
}
async function keepFile(blob, id) {
  if (!blob) return;
  navigator.storage?.persist?.().catch(() => {});
  try { await files('readwrite', s => s.put(blob, id)); }
  catch (err) { console.warn(err); toast('There was no room to keep a copy of this file. Your place and notes are saved, but you will need to open it yourself next time.'); }
}

async function openEpub(bytes, name, id, token, keepCopy) {
  let book, view;
  try {
    book = await Epub.parse(bytes);
    if (token !== openToken) { book.destroy(); return; }
    closeDoc();
    const pos = store.get('pos:' + id, {});
    const sizes = book.sections.map(p => book.zip.size(p));
    const doc = S = {
      kind: 'epub', id, name: book.title || name, book, sizes, count: book.sections.length, titles: book.titles, outline: book.toc,
      zoom: Number(pos.zoom) || 1, rotation: 0, page: clamp(pos.page ?? 1, 1, book.sections.length), anchor: null,
    };
    activate(bytes.length);
    view = S.view = Epub.createView($('book'), book, {
      notesFor: n => getDoc(id)?.notes.filter(x => x.page === n) ?? [],
      onMove(page, fy) { if (S !== doc) return; S.page = page; S.anchor = { page, fx: 0, fy }; updateChrome(); savePositionSoon(); },
      onScroll() { $('quote-btn').hidden = true; },
      onNext: () => step(1),
      onNote: editNote,
      onLink: goToDestination,
      onKey, onWheel: onEpubWheel, onPointerUp, wireDrop,
    });
    view.setStyle({ theme: settings.theme, layout: settings.layout, zoom: S.zoom });
    updateZoomLabel();
    renderPanel();
    await view.show(S.page, pos.anchor?.fy ?? 0);
    if (S !== doc) return;
    updateChrome();
    view.focus();
    await keepFile(keepCopy ? new Blob([bytes], { type: 'application/epub+zip' }) : null, id);
  } catch (err) {
    if (!view) book?.destroy();
    if (token !== openToken) return;
    console.error(err);
    loading();
    toast(err.code === 'drm' ? `“${name}” is copy-protected (DRM), so it can only be read in the store’s own app.`
      : err.code === 'invalid' ? `“${name}” is not a valid EPUB, or it is damaged.` : `Could not open “${name}”.`);
  }
}

async function openBytes(bytes, name, id, token, keepCopy) {
  if (Epub.isZip(bytes)) return openEpub(bytes, name, id, token, keepCopy);
  try { await loadPdfEngine(); }
  catch (err) {
    console.error(err);
    if (token === openToken) { loading(); toast('The PDF engine did not load. Check that the src folder is next to index.html and that your browser is up to date.'); }
    return;
  }
  if (token !== openToken) return;
  // PDF.js takes ownership of the bytes, so copy them first.
  const blob = keepCopy ? new Blob([bytes], { type: 'application/pdf' }) : null;
  const size = bytes.length;
  let cancelled = false, task, port;
  try {
    port = await startWorker();
    if (token !== openToken) { port?.terminate(); return; }
    task = pdfjs.getDocument({
      data: bytes, worker: port ? new pdfjs.PDFWorker({ port }) : null, BinaryDataFactory: LocalAssets, useWorkerFetch: false,
      cMapUrl: 'cmaps/', standardFontDataUrl: 'fonts/', wasmUrl: 'wasm/',
    });
    task.onPassword = async (submit, reason) => {
      loading();
      const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
      const answer = await ask({ title: wrong ? 'Wrong password, try again' : 'This PDF needs a password', type: 'password', ok: 'Open' });
      if (answer.action === 'ok') { loading('Opening…'); submit(answer.value); }
      else { cancelled = true; destroyTask(task, port); }
    };
    const pdf = await task.promise;

    // Every page size is needed up front, so the saved position lands exactly.
    const sizes = [];
    for (let start = 1; start <= pdf.numPages; start += 100) {
      const count = Math.min(100, pdf.numPages - start + 1);
      const batch = await Promise.all(Array.from({ length: count }, (_, i) => pdf.getPage(start + i)));
      if (token !== openToken) { destroyTask(task, port); return; }
      for (const p of batch) { const v = p.getViewport({ scale: 1 }); sizes.push({ w: v.width, h: v.height }); }
      if (pdf.numPages > 500) loading(`Reading pages… ${sizes.length} / ${pdf.numPages}`);
    }

    closeDoc();
    const pos = store.get('pos:' + id, {});
    S = {
      kind: 'pdf', id, name, pdf, task, port, sizes, count: pdf.numPages, rects: [], rows: [], scale: 1,
      zoom: pos.zoom ?? 'width', rotation: pos.rotation ?? 0,
      page: clamp(pos.page ?? 1, 1, pdf.numPages), pin: null, anchor: null, outline: undefined,
    };
    activate(size);
    const at = pos.anchor ?? { page: S.page, fx: 0.5, fy: -PAD / 1000 };
    relayout({ ...at, page: clamp(at.page, 1, S.count) });
    if (pos.page) setPin(S.page);
    updateChrome();
    renderPanel();
    loadOutline(S);
    viewer.focus({ preventScroll: true });

    await keepFile(blob, id);
  } catch (err) {
    if (!cancelled) destroyTask(task, port);
    if (cancelled || token !== openToken) { if (token === openToken) loading(); return; }
    console.error(err);
    loading();
    toast(err?.name === 'InvalidPDFException' ? `“${name}” is not a valid PDF or EPUB, or it is damaged.` : `Could not open “${name}”.`);
  }
}

function closeDoc() {
  if (!S) return;
  savePosition();
  for (const n of [...views.keys()]) dropView(n);
  if (S.kind === 'epub') S.view?.destroy(); else destroyTask(S.task, S.port);
  S = null;
}
