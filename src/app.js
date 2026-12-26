'use strict';
(async () => {

const $ = id => document.getElementById(id);
const viewer = $('viewer'), pagesEl = $('pages');
const PAD = 16, GAP = 12, CSS_UNITS = 96 / 72;
const MIN_ZOOM = 0.25, MAX_ZOOM = 5, MAX_CANVAS_PIXELS = 16_000_000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
function iconButton(name, label, onclick) {
  const b = el('button', { className: 'icon', title: label, onclick }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}
let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}
function loading(message) {
  $('loading').hidden = !message;
  $('loading').textContent = message || '';
}

/* ---------- Storage ----------
   localStorage: settings, reading positions, notes, bookmarks. It is synchronous,
   so a position can still be saved while the tab is closing.
   IndexedDB: the PDF files themselves. */

const store = {
  get(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem('pdfr:' + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('pdfr:' + key, JSON.stringify(value)); return true; }
    catch { toast('Could not save. The browser’s storage is full or blocked.'); return false; }
  },
  remove(key) { try { localStorage.removeItem('pdfr:' + key); } catch {} },
  docs() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('pdfr:doc:')) { const d = store.get(key.slice(5)); if (d) out.push(d); }
      }
    } catch {}
    return out;
  },
};
const getDoc = id => store.get('doc:' + id);
// Always re-read before changing, so two tabs on the same PDF don't overwrite each other.
function updateDoc(id, change) {
  const doc = getDoc(id) || { id, name: 'Untitled.pdf', pages: 0, bookmarks: [], notes: [] };
  change(doc);
  return store.set('doc:' + id, doc);
}

let dbPromise;
function db() {
  return dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('pdf-readit', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
}
async function files(mode, action) {
  const tx = (await db()).transaction('files', mode);
  return new Promise((resolve, reject) => {
    const req = action(tx.objectStore('files'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error || req.error);
  });
}

// Identifies a PDF by content, so a renamed or moved file keeps its notes. (cyrb53)
function hashBytes(bytes) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 2654435761);
    b = Math.imul(b ^ bytes[i], 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0') + '-' + bytes.length.toString(36);
}

/* ---------- PDF.js, loaded from strings because file:// blocks modules and fetch ---------- */

const blobUrl = src => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
let pdfjs, workerUrl;
try {
  pdfjs = await import(blobUrl(window.PDFJS_SRC.lib));
  // Used only if startWorker fails; PDF.js then runs on the main thread.
  pdfjs.GlobalWorkerOptions.workerSrc = blobUrl(window.PDFJS_SRC.worker);
  workerUrl = blobUrl(`import(URL.createObjectURL(new Blob([${JSON.stringify(window.PDFJS_SRC.worker)}], { type: 'text/javascript' })))
    .catch(e => setTimeout(() => { throw e; }));`);
  delete window.PDFJS_SRC;
} catch (err) {
  console.error(err);
  toast('The PDF engine did not load. Check that your browser is up to date.');
  return;
}

// Chrome refuses module workers on file://, but allows a classic worker that imports a module.
function startWorker() {
  return new Promise(resolve => {
    let port;
    const fail = why => { console.warn('PDF worker unavailable', why); port?.terminate(); resolve(null); };
    try { port = new Worker(workerUrl); } catch (err) { return fail(err); }
    const timer = setTimeout(() => fail('timeout'), 10_000);
    port.onerror = e => { clearTimeout(timer); fail(e.message); };
    port.onmessage = () => { clearTimeout(timer); port.onmessage = port.onerror = null; resolve(port); }; // PDF.js says "ready"
  });
}
async function destroyTask(task, port) {
  try { await task?.destroy(); } catch (err) { console.warn(err); }
  port?.terminate();
}

// Fonts and character maps are embedded in the page; unpack them only when a PDF needs them.
const packs = {};
const loadPack = name => packs[name] ??= JSON.parse($('pack-' + name).textContent);
class LocalAssets {
  async fetch({ kind, filename }) {
    const pack = loadPack({ cMapUrl: 'cmaps', standardFontDataUrl: 'fonts', wasmUrl: 'wasm' }[kind]);
    if (!pack[filename]) throw new Error('Missing asset ' + filename);
    return Uint8Array.from(atob(pack[filename]), c => c.charCodeAt(0));
  }
}

/* ---------- State ---------- */

const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
const settings = {
  theme: prefersDark ? 'dim' : 'light', layout: 'scroll', cover: true,
  sidebar: innerWidth > 860, tab: 'contents', ...store.get('settings', {}),
};
const saveSettings = () => store.set('settings', settings);

let S = null;         // the open document
let openToken = 0;    // guards against overlapping opens
const views = new Map(); // page number -> rendered page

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

/* ---------- Position ---------- */

// What is under a point in the viewer, as a page and fractions of that page.
function anchorAt(cx, cy) {
  const px = viewer.scrollLeft + cx, py = viewer.scrollTop + cy;
  let best = null, bestDistance = Infinity;
  S.rects.forEach((r, i) => {
    if (!r) return;
    const dy = Math.max(r.y - py, 0, py - r.y - r.h), dx = Math.max(r.x - px, 0, px - r.x - r.w);
    const distance = dy * 1e4 + dx;
    if (distance < bestDistance) { bestDistance = distance; best = i; }
  });
  const r = S.rects[best];
  return { page: best + 1, fx: (px - r.x) / r.w, fy: (py - r.y) / r.h };
}
function scrollToAnchor(a, cx, cy) {
  const r = S.rects[a.page - 1];
  viewer.scrollLeft = r.x + a.fx * r.w - cx;
  viewer.scrollTop = r.y + a.fy * r.h - cy;
}
const midX = () => viewer.clientWidth / 2;

let saveTimer;
function savePosition() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!S?.anchor) return;
  store.set('pos:' + S.id, { page: S.page, anchor: S.anchor, zoom: S.zoom, rotation: S.rotation, progress: progress() });
}
// How far through the book you are, from 0 to 1.
function progress() {
  if (S.kind !== 'epub') return S.page / S.count;
  if (S.page === S.count && S.view?.atEdge(1)) return 1;
  const sum = list => list.reduce((a, b) => a + b, 0);
  return (sum(S.sizes.slice(0, S.page - 1)) + S.anchor.fy * S.sizes[S.page - 1]) / (sum(S.sizes) || 1);
}
function savePositionSoon() { saveTimer ??= setTimeout(savePosition, 300); }

/* ---------- Layout ---------- */

function buildRows() {
  const rows = [];
  if (settings.layout === 'spread') {
    let n = 1;
    if (settings.cover) rows.push([n++]);
    for (; n <= S.count; n += 2) rows.push(n < S.count ? [n, n + 1] : [n]);
  } else {
    for (let n = 1; n <= S.count; n++) rows.push([n]);
  }
  return rows;
}
const rowIndex = n => S.rows.findIndex(row => row.includes(n));

function relayout(anchor, cx = midX(), cy = 0) {
  if (S?.kind !== 'pdf' || !viewer.clientWidth) return;
  const W = viewer.clientWidth, H = viewer.clientHeight;
  const sizeOf = n => { const { w, h } = S.sizes[n - 1]; return S.rotation % 180 ? { w: h, h: w } : { w, h }; };
  S.rows = buildRows();
  const current = S.rows[rowIndex(anchor.page)];

  const natural = current.map(sizeOf);
  const byWidth = (W - 2 * PAD - GAP * (current.length - 1)) / natural.reduce((sum, p) => sum + p.w, 0);
  const byHeight = (H - 2 * PAD) / Math.max(...natural.map(p => p.h));
  S.scale = S.zoom === 'width' ? byWidth : S.zoom === 'page' ? Math.min(byWidth, byHeight) : S.zoom * CSS_UNITS;
  S.scale = Math.max(S.scale, 0.05);

  const shown = settings.layout === 'single' ? [current] : S.rows;
  const laid = shown.map(row => row.map(n => {
    const { w, h } = sizeOf(n);
    return { n, w: Math.floor(w * S.scale), h: Math.floor(h * S.scale) };
  }));
  const rowWidth = row => row.reduce((sum, p) => sum + p.w, 0) + GAP * (row.length - 1);
  const total = Math.max(W, ...laid.map(row => rowWidth(row) + 2 * PAD));
  S.rects = new Array(S.count).fill(null);
  let y = PAD;
  for (const row of laid) {
    const height = Math.max(...row.map(p => p.h));
    if (settings.layout === 'single') y = Math.max(PAD, (H - height) / 2);
    let x = (total - rowWidth(row)) / 2;
    for (const p of row) {
      S.rects[p.n - 1] = { x, y: y + (height - p.h) / 2, w: p.w, h: p.h };
      x += p.w + GAP;
    }
    y += height + GAP;
  }
  pagesEl.style.width = total + 'px';
  pagesEl.style.height = Math.floor(y - GAP + PAD) + 'px';

  scrollToAnchor(anchor, cx, cy);
  S.anchor = anchorAt(midX(), 0);
  for (const [n, v] of views) S.rects[n - 1] ? placeView(n, v) : dropView(n);
  onScroll();
  updateZoomLabel();
}

function onScroll() {
  if (S?.kind !== 'pdf' || !viewer.clientWidth) return;
  S.anchor = anchorAt(midX(), 0);
  if (S.pin && Math.abs(viewer.scrollTop - S.pin.top) > 2) S.pin = null;
  const page = S.pin ? S.pin.page : mostVisiblePage();
  if (page !== S.page) { S.page = page; updateChrome(); }
  syncViews();
  savePositionSoon();
}
function mostVisiblePage() {
  const top = viewer.scrollTop, bottom = top + viewer.clientHeight;
  let best = S.anchor.page, bestShare = 0;
  for (let i = 0; i < S.rects.length; i++) {
    const r = S.rects[i];
    if (!r || r.y + r.h < top) continue;
    if (r.y > bottom) break;
    // Share of the page or of the screen, whichever is larger.
    const seen = Math.min(bottom, r.y + r.h) - Math.max(top, r.y);
    const share = Math.max(seen / r.h, seen / (bottom - top));
    if (share > bestShare + 0.01) { bestShare = share; best = i + 1; }
  }
  return best;
}
// Near the end of a document a page can't always scroll to the top. The pin keeps the
// page you asked for as the current one until you scroll away.
function setPin(page) { S.pin = { page, top: viewer.scrollTop }; S.page = page; }

function goTo(page, fy = null, keepLeft = false) {
  if (!S) return;
  page = clamp(page, 1, S.count);
  if (S.kind === 'epub') return showSection(page, fy ?? 0);
  const left = viewer.scrollLeft;
  if (settings.layout === 'single' && !S.rects[page - 1]) relayout({ page, fx: 0.5, fy: 0 });
  const r = S.rects[page - 1];
  viewer.scrollTop = fy == null ? r.y - PAD : r.y + fy * r.h - 40;
  if (keepLeft) viewer.scrollLeft = left;
  // When keeping the sideways position, move only if none of the row would be showing.
  const row = S.rows[rowIndex(page)].map(n => S.rects[n - 1]), end = row.at(-1);
  const from = viewer.scrollLeft, to = from + viewer.clientWidth;
  if (keepLeft ? end.x + end.w <= from || row[0].x >= to : r.x < from || r.x + r.w > to) viewer.scrollLeft = r.x - PAD;
  setPin(page);
  onScroll();
  updateChrome();
}
function showSection(page, place) {
  S.view?.show(page, place).catch(err => { console.error(err); toast('Could not show that part of the book.'); });
}
function step(direction) {
  if (!S) return false;
  if (S.kind === 'epub') {
    if (S.view?.turn(direction)) return true;
    const next = S.page + direction;
    if (next < 1 || next > S.count) return false;
    showSection(next, direction < 0 && settings.layout !== 'scroll' ? 'end' : 0);
    return true;
  }
  const row = S.rows[rowIndex(S.page) + direction];
  if (row) goTo(row[0], null, true);
  return !!row;
}

/* ---------- Continue reading: scroll almost a screen, then move to the next page or section ---------- */

const OVERLAP = 0.15; // share of the screen that stays visible, so you don't lose your line
let glide = null;     // the scroll in progress
function glideTo(box, target) {
  const jump = top => box.scrollTo({ top, behavior: 'instant' });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return jump(target);
  const mine = glide = { box, target }, from = box.scrollTop, start = performance.now();
  let last = from;
  const tick = now => {
    if (glide !== mine) return;
    // Stop if something else scrolled, such as the reader's trackpad.
    if (Math.abs(box.scrollTop - last) > 1) { glide = null; return; }
    const t = clamp((now - start) / 400, 0, 1);
    jump(from + (target - from) * (1 - (1 - t) ** 3));
    last = box.scrollTop;
    if (t < 1) requestAnimationFrame(tick); else glide = null;
  };
  requestAnimationFrame(tick);
}
function readOn(repeat = false) {
  if (!S) return;
  const epub = S.kind === 'epub';
  const end = () => toast('You’ve reached the end.');
  if (epub && settings.layout !== 'scroll') { if (!step(1)) end(); return; }
  const box = epub ? S.view?.scroller() : viewer;
  if (!box) return;
  const bottom = box.scrollHeight - box.clientHeight;
  if (bottom - box.scrollTop > PAD) {
    const moving = glide?.box === box;
    if (moving && repeat) return;
    const from = moving ? glide.target : box.scrollTop;
    glideTo(box, Math.min(bottom, from + box.clientHeight * (1 - OVERLAP)));
  } else if (!repeat) {
    glide = null;
    if (!(epub || settings.layout === 'single') || !step(1)) end();
  }
}

/* ---------- Rendering: only pages near the screen exist in the DOM ---------- */

function placeView(n, v) {
  const r = S.rects[n - 1];
  Object.assign(v.el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  v.el.style.setProperty('--total-scale-factor', S.scale);
}
function dropView(n) {
  const v = views.get(n);
  if (!v) return;
  views.delete(n);
  v.task?.cancel();
  v.textLayer?.cancel();
  if (v.canvas) v.canvas.width = v.canvas.height = 0; // frees memory promptly in Safari
  v.el.remove();
}
function syncViews() {
  const top = viewer.scrollTop, H = viewer.clientHeight;
  const wanted = new Set();
  S.rects.forEach((r, i) => { if (r && r.y + r.h > top - H && r.y < top + 2 * H) wanted.add(i + 1); });
  for (const n of [...views.keys()]) if (!wanted.has(n)) dropView(n);
  for (const n of wanted) {
    if (views.has(n)) continue;
    const v = { el: el('div', { className: 'page' }) };
    v.el.dataset.page = n;
    views.set(n, v);
    placeView(n, v);
    pagesEl.append(v.el);
  }
  pump();
}

let rendering = false, zooming = false, zoomTimer;
async function pump() {
  if (rendering || zooming || !S) return;
  const doc = S;
  const middle = viewer.scrollTop + viewer.clientHeight / 2;
  const distance = n => { const r = S.rects[n - 1]; return Math.max(r.y - middle, middle - r.y - r.h, 0); };
  const key = `${S.scale}|${S.rotation}|${devicePixelRatio}`;
  const next = [...views].filter(([, v]) => v.key !== key).sort((a, b) => distance(a[0]) - distance(b[0]))[0];
  if (!next) return;
  rendering = true;
  const [n, v] = next;
  v.key = key;
  try { await renderView(doc, n, v); }
  catch (err) { if (err?.name !== 'RenderingCancelledException' && err?.name !== 'AbortException' && doc === S) console.error('Page', n, err); }
  rendering = false;
  pump();
}
async function renderView(doc, n, v) {
  const page = await doc.pdf.getPage(n);
  const alive = () => doc === S && views.get(n) === v;
  if (!alive()) return;
  const viewport = page.getViewport({ scale: doc.scale, rotation: (page.rotate + doc.rotation) % 360 });
  const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)));
  const canvas = el('canvas', { width: Math.floor(viewport.width * ratio), height: Math.floor(viewport.height * ratio) });
  v.task = page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
  await v.task.promise;
  if (!alive()) return;
  // Swap once finished, so zooming never flashes blank pages.
  if (v.canvas) { v.canvas.replaceWith(canvas); v.canvas.width = 0; } else v.el.prepend(canvas);
  v.canvas = canvas;

  if (v.rotation === doc.rotation) return; // text and links scale by CSS
  v.rotation = doc.rotation;
  v.el.querySelectorAll('.textLayer, .link').forEach(e => e.remove());
  const layer = el('div', { className: 'textLayer' });
  v.el.append(layer);
  v.textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
  await v.textLayer.render();
  layer.append(el('div', { className: 'endOfContent' }));
  if (!alive()) return;
  addLinks(v, await page.getAnnotations(), viewport);
  if (alive()) drawPins(n, v);
}

function addLinks(v, annotations, viewport) {
  for (const a of annotations) {
    if (a.subtype !== 'Link' || !(a.url || a.dest)) continue;
    const [x1, y1] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
    const link = el('a', { className: 'link', href: a.url || '#' });
    if (a.url) { link.target = '_blank'; link.rel = 'noopener noreferrer'; link.title = a.url; }
    else link.onclick = e => { e.preventDefault(); goToDestination(a.dest); };
    link.setAttribute('aria-label', a.url || 'Go to a place in this document');
    Object.assign(link.style, {
      left: 100 * Math.min(x1, x2) / viewport.width + '%', top: 100 * Math.min(y1, y2) / viewport.height + '%',
      width: 100 * Math.abs(x2 - x1) / viewport.width + '%', height: 100 * Math.abs(y2 - y1) / viewport.height + '%',
    });
    v.el.append(link);
  }
}
async function goToDestination(dest) {
  const doc = S;
  if (doc.kind === 'epub') {
    const n = doc.book.sections.indexOf(dest.path) + 1;
    if (n) showSection(n, { id: dest.id }); else toast('That link points to a place that isn’t in this book.');
    return;
  }
  try {
    if (typeof dest === 'string') dest = await doc.pdf.getDestination(dest);
    if (!Array.isArray(dest)) return;
    const n = (typeof dest[0] === 'object' ? await doc.pdf.getPageIndex(dest[0]) : dest[0]) + 1;
    const kind = dest[1]?.name;
    const y = kind === 'XYZ' ? dest[3] : kind === 'FitH' || kind === 'FitBH' ? dest[2] : null;
    const fy = y == null ? null : (await fractionOf(doc, n, [dest[2] ?? 0, y])).fy;
    if (doc === S) goTo(n, fy);
  } catch (err) { console.warn(err); toast('That link points to a place that isn’t in this document.'); }
}
// Converts a point in PDF units into fractions of the page as currently rotated.
async function fractionOf(doc, n, [x, y]) {
  if (doc.kind === 'epub') return { fx: 0, fy: y }; // already a fraction of the section's text
  const page = await doc.pdf.getPage(n);
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + doc.rotation) % 360 });
  const [px, py] = vp.convertToViewportPoint(x, y);
  return { fx: px / vp.width, fy: py / vp.height };
}

/* ---------- Zoom, view options ---------- */

const zoomFactor = () => S.kind === 'epub' ? S.zoom : S.scale / CSS_UNITS;
function setZoom(zoom, cx = midX(), cy = 0) {
  if (!S) return;
  if (S.kind === 'epub') {
    S.zoom = typeof zoom === 'number' ? clamp(zoom, 0.5, 3) : 1;
    S.view?.setStyle({ zoom: S.zoom });
    updateZoomLabel();
    return;
  }
  const anchor = anchorAt(cx, cy);
  if (typeof zoom === 'number') zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const page = S.page;
  // Stretch what's already drawn while zooming; redraw sharply once it settles.
  zooming = true;
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => { zooming = false; pump(); }, 140);
  S.zoom = zoom;
  relayout(anchor, cx, cy);
  if (zoom === 'page') goTo(page);
  else if (cy === 0 && S.page !== page) { setPin(page); updateChrome(); }
}
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
function zoomStep(direction) {
  if (!S) return;
  const z = zoomFactor();
  const next = direction > 0 ? ZOOM_STEPS.find(s => s > z * 1.01) : ZOOM_STEPS.findLast(s => s < z * 0.99);
  if (next) setZoom(next);
}
function updateZoomLabel() {
  const select = $('zoom'), value = String(S.zoom);
  if ([...select.options].some(o => o.value === value)) { select.value = value; }
  else { $('zoom-custom').textContent = Math.round(S.zoom * 100) + '%'; select.value = 'custom'; }
  select.title = `${S.kind === 'epub' ? 'Text size' : 'Zoom'}: ${Math.round(zoomFactor() * 100)}%`;
}
function applySettings() {
  document.documentElement.dataset.theme = settings.theme;
  document.body.classList.toggle('no-sidebar', !settings.sidebar);
  for (const name of ['theme', 'layout'])
    document.querySelectorAll(`input[name=${name}]`).forEach(i => { i.checked = i.value === settings[name]; });
  $('cover').checked = settings.cover;
  $('cover').disabled = settings.layout !== 'spread';
}
function keepPlace(change) {
  const page = S?.page, anchor = S?.anchor;
  change();
  applySettings();
  saveSettings();
  if (!S) return;
  if (S.kind === 'epub') { S.view?.setStyle({ theme: settings.theme, layout: settings.layout }); updateChrome(); return; }
  relayout(anchor.page === page ? anchor : { page, fx: 0.5, fy: 0 });
  setPin(page);
  updateChrome();
}
function rotate() {
  if (S?.kind !== 'pdf') return;
  const page = S.page;
  S.rotation = (S.rotation + 90) % 360;
  relayout({ page, fx: 0.5, fy: 0 });
  goTo(page);
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => toast('Fullscreen is not available here.'));
}
function toggleSidebar() { settings.sidebar = !settings.sidebar; applySettings(); saveSettings(); }

/* ---------- Dialog ---------- */

function ask({ title, value = '', quote = '', type = 'text', ok = 'Save', canDelete = false }) {
  const d = $('dialog'), area = d.querySelector('textarea'), input = d.querySelector('input');
  const long = type === 'note', field = long ? area : input;
  d.querySelector('h2').textContent = title;
  d.querySelector('blockquote').textContent = quote;
  d.querySelector('blockquote').hidden = !quote;
  area.hidden = !long;
  input.hidden = long;
  input.type = type === 'password' ? 'password' : 'text';
  field.value = value;
  field.setAttribute('aria-label', title);
  d.querySelector('[value=delete]').hidden = !canDelete;
  d.querySelector('[value=ok]').textContent = ok;
  d.returnValue = '';
  if (d.open) d.close();
  d.showModal();
  field.focus();
  return new Promise(resolve => {
    d.onclose = () => { const result = { action: d.returnValue, value: field.value }; field.value = ''; resolve(result); };
  });
}
$('dialog').querySelector('[data-cancel]').onclick = () => $('dialog').close('');
// Enter in the single-line field must press Save, not the first button (Delete).
$('dialog').querySelector('input').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('dialog').close('ok'); }
};
$('dialog').querySelector('textarea').onkeydown = e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('dialog').close('ok'); }
};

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

/* ---------- Sidebar ---------- */

async function loadOutline(doc) {
  try { doc.outline = await doc.pdf.getOutline() || []; } catch { doc.outline = []; }
  if (doc === S && settings.tab === 'contents') renderPanel();
}
function renderPanel() {
  document.querySelectorAll('[role=tab]').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === settings.tab));
  if (!S) return;
  const panel = $('panel'), doc = getDoc(S.id);
  const empty = text => el('p', { className: 'empty', textContent: text });
  if (settings.tab === 'contents') {
    panel.replaceChildren(!S.outline ? empty('Loading…') : S.outline.length ? outlineList(S.outline, 0) : empty(S.kind === 'epub' ? 'This book has no table of contents.' : 'This PDF has no table of contents.'));
    return;
  }
  if (settings.tab === 'bookmarks') {
    const items = [...doc.bookmarks].sort((a, b) => a.page - b.page || a.fy - b.fy);
    panel.replaceChildren(items.length ? el('ul', {}, ...items.map(b => el('li', { className: 'item' },
      el('button', { className: 'go', onclick: () => goTo(b.page, S.kind === 'epub' || b.fy > 0.02 ? b.fy : null) },
        b.label || placeName(b.page), b.label ? el('span', { className: 'page-no', textContent: placeName(b.page) }) : null),
      iconButton('edit', 'Rename bookmark', () => renameBookmark(b)),
      iconButton('close', 'Remove bookmark', () => removeItem('bookmarks', b.id)),
    ))) : empty('No bookmarks yet. Press B to bookmark your place.'));
    return;
  }
  const notes = [...doc.notes].sort((a, b) => a.page - b.page || a.created - b.created);
  panel.replaceChildren(notes.length ? el('ul', {}, ...notes.map(note => el('li', { className: 'item' },
    el('button', { className: 'go', onclick: async () => { const d = S, { fy } = await fractionOf(d, note.page, note.at); if (d === S) goTo(note.page, clamp(fy, 0, 1)); } },
      el('span', { className: 'page-no', textContent: placeName(note.page) }),
      note.quote ? el('span', { className: 'quote', textContent: note.quote }) : null,
      note.text ? el('span', { className: 'body', textContent: note.text }) : null),
    iconButton('edit', 'Edit note', () => editNote(note)),
  ))) : empty('No notes yet. Select some text, or press N to add a note here.'));
}
function outlineList(items, depth) {
  return el('ul', {}, ...items.map(item => {
    const li = el('li');
    const row = el('div', { className: 'item' });
    if (item.items?.length) {
      let child = null;
      const twist = iconButton('next', 'Show or hide subsections', () => toggle());
      twist.classList.add('twist');
      const toggle = () => {
        if (!child) li.append(child = outlineList(item.items, depth + 1)); else child.hidden = !child.hidden;
        twist.setAttribute('aria-expanded', !child.hidden);
      };
      twist.setAttribute('aria-expanded', 'false');
      row.append(twist);
      li.append(row);
      if (depth === 0 && items.length <= 30) toggle();
    } else {
      row.append(el('span', { className: 'twist-space' }));
      li.append(row);
    }
    row.append(el('button', { className: 'go', textContent: item.title, onclick: () => {
      if (item.dest) goToDestination(item.dest);
      else if (item.url) window.open(item.url, '_blank', 'noopener');
    } }));
    return li;
  }));
}
function updateChrome() {
  if (!S) return;
  if (document.activeElement !== $('page-input')) $('page-input').value = S.page;
  $('btn-bookmark').setAttribute('aria-pressed', bookmarksHere().length > 0);
  if (S.kind === 'epub') {
    if (S.anchor) $('page-count').textContent = `${S.count} · ${Math.round(progress() * 100)}%`;
    const paged = settings.layout !== 'scroll';
    $('btn-prev').disabled = S.page <= 1 && (!paged || !!S.view?.atEdge(-1));
    $('btn-next').disabled = S.page >= S.count && (!paged || !!S.view?.atEdge(1));
    return;
  }
  const row = rowIndex(S.page);
  $('btn-prev').disabled = row <= 0;
  $('btn-next').disabled = row >= S.rows.length - 1;
}

/* ---------- Recent ---------- */

function showHome(show) {
  document.body.classList.toggle('show-home', show);
  if (show || !S) { savePosition(); renderRecent(); }
}
function renderRecent() {
  const docs = store.docs().filter(d => d.openedAt && !d.hidden).sort((a, b) => b.openedAt - a.openedAt);
  $('recent-empty').hidden = docs.length > 0;
  $('recent-list').hidden = !docs.length;
  $('recent-list').replaceChildren(...docs.map(d => {
    const pos = store.get('pos:' + d.id) ?? {}, page = pos.page ?? 1, epub = d.kind === 'epub';
    const read = epub ? pos.progress ?? 0 : page / (d.pages || 1);
    const count = (n, word) => n ? ` · ${n} ${word}${n > 1 ? 's' : ''}` : '';
    const opened = new Date(d.openedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return el('li', {},
      el('button', { className: 'go', onclick: () => S?.id === d.id ? showHome(false) : openRecent(d.id) },
        el('span', { className: 'name', textContent: d.name }),
        el('span', { className: 'meta', textContent: `${epub ? `EPUB · ${Math.round(read * 100)}% read` : `PDF · Page ${page} of ${d.pages}`} · ${opened} · ${(d.size / 1048576).toFixed(1)} MB${count(d.notes.length, 'note')}${count(d.bookmarks.length, 'bookmark')}` }),
        el('progress', { max: 1, value: read })),
      iconButton('close', `Remove ${d.name} from recent`, () => removeRecent(d)));
  }));
}
async function removeRecent(d) {
  if (S?.id === d.id) {
    closeDoc();
    document.body.classList.add('no-doc');
    document.title = 'Where Was I?';
  }
  if (store.get('last') === d.id) store.remove('last');
  try { await files('readwrite', s => s.delete(d.id)); } catch (err) { console.warn(err); }
  const latest = getDoc(d.id);
  if (latest && latest.notes.length + latest.bookmarks.length) {
    updateDoc(d.id, x => { x.hidden = true; });
    toast('Removed. Its notes and bookmarks are kept, and come back if you open the file again.');
  } else {
    store.remove('doc:' + d.id);
    store.remove('pos:' + d.id);
    toast('Removed from recent.');
  }
  renderRecent();
}

function exportData() {
  const docs = store.docs().filter(d => d.notes.length + d.bookmarks.length)
    .map(({ id, name, pages, notes, bookmarks }) => ({ id, name, pages, notes, bookmarks }));
  if (!docs.length) return toast('There are no notes or bookmarks to export yet.');
  const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'pdf-readit', version: 1, docs }, null, 2)], { type: 'application/json' }));
  el('a', { href: url, download: `where-was-i-notes-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'pdf-readit' || !Array.isArray(data.docs)) throw new Error('wrong format');
    const page = x => Number.isInteger(x.page) && x.page > 0 && typeof x.id === 'string';
    const time = x => ({ created: +x.created || 0, updated: +x.updated || 0 });
    const merge = (mine, theirs) => {
      const all = new Map(mine.map(x => [x.id, x]));
      for (const x of theirs) if (!all.has(x.id) || all.get(x.id).updated < x.updated) all.set(x.id, x);
      return [...all.values()];
    };
    let count = 0;
    for (const d of data.docs) {
      if (typeof d.id !== 'string') continue;
      const notes = (d.notes || []).filter(x => page(x) && Array.isArray(x.at) && x.at.length === 2 && x.at.every(Number.isFinite))
        .map(x => ({ id: x.id, page: x.page, at: x.at, quote: String(x.quote || ''), text: String(x.text || ''), ...time(x) }));
      const bookmarks = (d.bookmarks || []).filter(page)
        .map(x => ({ id: x.id, page: x.page, fy: clamp(+x.fy || 0, 0, 1), label: String(x.label || ''), ...time(x) }));
      const saved = updateDoc(d.id, mine => {
        if (!mine.openedAt) { mine.name = String(d.name || mine.name); mine.pages = +d.pages || 0; }
        mine.notes = merge(mine.notes, notes);
        mine.bookmarks = merge(mine.bookmarks, bookmarks);
      });
      if (!saved) return;
      count++;
    }
    refreshItems();
    renderRecent();
    toast(`Imported notes and bookmarks for ${count} book${count === 1 ? '' : 's'}. They appear when you open each one.`);
  } catch (err) { console.warn(err); toast('That file is not a “Where Was I?” export.'); }
}

/* ---------- Events ---------- */

$('btn-open').onclick = $('btn-home-open').onclick = () => $('file-input').click();
$('file-input').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
$('btn-recent').onclick = () => showHome(!document.body.classList.contains('show-home'));
$('btn-home-close').onclick = () => showHome(false);
$('btn-export').onclick = exportData;
$('btn-import').onclick = () => $('import-input').click();
$('import-input').onchange = e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; };
$('btn-sidebar').onclick = toggleSidebar;
$('btn-prev').onclick = () => step(-1);
$('btn-next').onclick = () => step(1);
$('btn-continue').onclick = () => readOn();
$('btn-zoom-in').onclick = () => zoomStep(1);
$('btn-zoom-out').onclick = () => zoomStep(-1);
$('zoom').onchange = e => { const v = e.target.value; setZoom(Number(v) || v); focusReader(); };
$('btn-bookmark').onclick = toggleBookmark;
$('btn-note').onmousedown = $('quote-btn').onmousedown = e => e.preventDefault(); // keep the text selection
$('btn-note').onclick = $('quote-btn').onclick = addNote;
$('btn-rotate').onclick = rotate;
$('btn-fullscreen').onclick = toggleFullscreen;
$('page-input').onfocus = e => e.target.select();
$('page-input').onblur = updateChrome;
$('page-input').onkeydown = e => {
  if (e.key === 'Enter') { const n = parseInt(e.target.value, 10); if (n) goTo(n); focusReader(); }
  if (e.key === 'Escape') focusReader();
};
document.querySelectorAll('[role=tab]').forEach(t => { t.onclick = () => { settings.tab = t.dataset.tab; saveSettings(); renderPanel(); }; });
document.querySelectorAll('input[name=theme], input[name=layout]').forEach(i => { i.onchange = () => keepPlace(() => { settings[i.name] = i.value; }); });
$('cover').onchange = e => keepPlace(() => { settings.cover = e.target.checked; });

function focusReader() { if (S?.kind === 'epub') S.view?.focus(); else viewer.focus({ preventScroll: true }); }

let frame = 0;
viewer.addEventListener('scroll', () => {
  $('quote-btn').hidden = true;
  frame ||= requestAnimationFrame(() => { frame = 0; onScroll(); });
});
new ResizeObserver(() => {
  if (!S?.anchor || !viewer.clientWidth) return;
  const page = S.page, pinned = S.pin;
  relayout(S.anchor);
  if (pinned) { setPin(page); updateChrome(); }
}).observe(viewer);

// Pinch on a trackpad arrives as ctrl+wheel. In one-page layout, a fresh scroll
// that starts at the edge of the page turns it.
let lastWheel = 0, turnArmed = 0;
viewer.addEventListener('wheel', e => {
  if (!S) return;
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    const box = viewer.getBoundingClientRect();
    const delta = clamp(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -50, 50);
    setZoom(zoomFactor() * Math.exp(-delta * 0.008), e.clientX - box.left, e.clientY - box.top);
    return;
  }
  if (settings.layout !== 'single' || !e.deltaY) return;
  const direction = Math.sign(e.deltaY);
  if (e.timeStamp - lastWheel > 180) turnArmed = atEdge(direction) ? direction : 0;
  lastWheel = e.timeStamp;
  if (turnArmed === direction) { turnArmed = 0; e.preventDefault(); turn(direction); }
}, { passive: false });
const atEdge = d => d > 0 ? viewer.scrollTop + viewer.clientHeight >= viewer.scrollHeight - 2 : viewer.scrollTop <= 1;
function turn(direction) {
  if (step(direction) && direction < 0) { const p = S.page; viewer.scrollTop = viewer.scrollHeight; setPin(p); onScroll(); }
}
// In an EPUB, zoom changes the text size, and each fresh scroll turns a page or,
// at the end of a section, moves to the next one.
let epubZoom = 0, epubZoomTimer;
function onEpubWheel(e) {
  if (!S) return;
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    epubZoom += clamp(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -50, 50);
    epubZoomTimer ??= setTimeout(() => { setZoom(zoomFactor() * Math.exp(-epubZoom * 0.008)); epubZoom = 0; epubZoomTimer = null; }, 70);
    return;
  }
  const paged = settings.layout !== 'scroll';
  if (paged) e.preventDefault();
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? (paged ? e.deltaX : 0) : e.deltaY, direction = Math.sign(delta);
  if (!direction) return;
  if (e.timeStamp - lastWheel > 180) turnArmed = paged || S.view.atEdge(direction) ? direction : 0;
  lastWheel = e.timeStamp;
  if (turnArmed === direction) { turnArmed = 0; if (!paged) e.preventDefault(); stepReading(direction); }
}
// Like step, but going back lands at the end of the previous section.
function stepReading(direction) {
  if (settings.layout === 'scroll' && direction < 0) { if (S.page > 1) showSection(S.page - 1, 'end'); } else step(direction);
}
// Safari's own pinch events.
let gestureStart = 1;
viewer.addEventListener('gesturestart', e => { e.preventDefault(); if (S) gestureStart = zoomFactor(); });
viewer.addEventListener('gesturechange', e => {
  e.preventDefault();
  const box = viewer.getBoundingClientRect();
  setZoom(gestureStart * e.scale, e.clientX - box.left, e.clientY - box.top);
});

pagesEl.addEventListener('pointerdown', e => e.target.closest('.textLayer')?.classList.add('selecting'));
function onPointerUp() {
  document.querySelectorAll('.textLayer.selecting').forEach(t => t.classList.remove('selecting'));
  setTimeout(() => {
    const q = selectedQuote(), b = $('quote-btn');
    b.hidden = !q;
    if (!q) return;
    b.style.left = clamp(q.last.right - 40, 8, innerWidth - 120) + 'px';
    b.style.top = clamp(q.last.bottom + 6, 8, innerHeight - 44) + 'px';
  });
}
document.addEventListener('pointerup', onPointerUp);

function onKey(e) {
  if ($('dialog').open) return;
  const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
  if (mod && !e.altKey) {
    if (key === 'o') { e.preventDefault(); $('file-input').click(); }
    else if (S && (key === '=' || key === '+')) { e.preventDefault(); zoomStep(1); }
    else if (S && key === '-') { e.preventDefault(); zoomStep(-1); }
    else if (S && key === '0') { e.preventDefault(); setZoom('width'); }
    return;
  }
  if (e.altKey || e.target.closest('input, select, textarea, [popover]')) return;
  if (key === 'r') return showHome(!document.body.classList.contains('show-home'));
  if (key === 'f') return toggleFullscreen();
  if (!S) return;
  if (document.body.classList.contains('show-home')) { if (key === 'escape') showHome(false); return; }
  const single = settings.layout === 'single', wide = viewer.scrollWidth > viewer.clientWidth + 1;
  const onButton = e.target.closest('button, a');
  if (key === ' ' && !e.shiftKey && !onButton) { e.preventDefault(); readOn(e.repeat); return; }
  if (S.kind === 'epub') {
    const paged = settings.layout !== 'scroll';
    const down = key === 'pagedown' || key === 'arrowdown';
    const up = key === 'pageup' || key === 'arrowup' || (key === ' ' && !onButton);
    if ((down || up) && (paged || S.view?.atEdge(down ? 1 : -1))) { e.preventDefault(); if (!e.repeat || paged) stepReading(down ? 1 : -1); return; }
  }
  if (key === 'arrowright' && !wide) { e.preventDefault(); step(1); }
  else if (key === 'arrowleft' && !wide) { e.preventDefault(); step(-1); }
  else if (key === 'home') { e.preventDefault(); goTo(1); }
  else if (key === 'end') { e.preventDefault(); goTo(S.count); }
  else if (single && (key === 'pagedown' || key === 'arrowdown') && atEdge(1)) { e.preventDefault(); turn(1); }
  else if (single && (key === 'pageup' || key === 'arrowup' || (key === ' ' && e.shiftKey && !onButton)) && atEdge(-1)) { e.preventDefault(); turn(-1); }
  else if (key === '+' || key === '=') zoomStep(1);
  else if (key === '-') zoomStep(-1);
  else if (key === 'b') toggleBookmark();
  else if (key === 'n') { e.preventDefault(); addNote(); }
  else if (key === 's') toggleSidebar();
}
document.addEventListener('keydown', onKey);

const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
function wireDrop(target) {
target.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); $('drop-hint').hidden = false; } });
target.addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop-hint').hidden = true; });
target.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('drop-hint').hidden = true;
  openFile(e.dataTransfer.files[0]);
});
}
wireDrop(window);

addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', () => { if (document.hidden) savePosition(); });
addEventListener('storage', e => { // changes made in another tab
  if (S && e.key === 'pdfr:doc:' + S.id && getDoc(S.id)) refreshItems();
  if (e.key?.startsWith('pdfr:doc:')) renderRecent();
});

/* ---------- Start ---------- */

applySettings();
renderPanel();
renderRecent();
const last = store.get('last');
if (last && getDoc(last)) openRecent(last);

})();
