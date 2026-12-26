'use strict';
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
    else onAnyClick(link, e => { e.preventDefault(); followLink(a.dest, e); });
    link.setAttribute('aria-label', a.url || 'Go to a place in this document');
    Object.assign(link.style, {
      left: 100 * Math.min(x1, x2) / viewport.width + '%', top: 100 * Math.min(y1, y2) / viewport.height + '%',
      width: 100 * Math.abs(x2 - x1) / viewport.width + '%', height: 100 * Math.abs(y2 - y1) / viewport.height + '%',
    });
    v.el.append(link);
  }
}
async function goToDestination(dest) {
  const doc = S, to = await findDestination(doc, dest);
  if (to && doc === S) goTo(to.page, to.fy);
}
// Finds where a link inside a book leads, as a page or section and a place in it.
async function findDestination(doc, dest) {
  if (doc.kind === 'epub') {
    const page = doc.book.sections.indexOf(dest.path) + 1;
    if (page) return { page, fy: { id: dest.id } };
    toast('That link points to a place that isn’t in this book.');
    return null;
  }
  try {
    if (typeof dest === 'string') dest = await doc.pdf.getDestination(dest);
    if (!Array.isArray(dest)) return null;
    const n = (typeof dest[0] === 'object' ? await doc.pdf.getPageIndex(dest[0]) : dest[0]) + 1;
    const kind = dest[1]?.name;
    const y = kind === 'XYZ' ? dest[3] : kind === 'FitH' || kind === 'FitBH' ? dest[2] : null;
    const fy = y == null ? null : (await fractionOf(doc, n, [dest[2] ?? 0, y])).fy;
    return { page: n, fy };
  } catch (err) { console.warn(err); toast('That link points to a place that isn’t in this document.'); return null; }
}
// Converts a point in PDF units into fractions of the page as currently rotated.
async function fractionOf(doc, n, [x, y]) {
  if (doc.kind === 'epub') return { fx: 0, fy: y }; // already a fraction of the section's text
  const page = await doc.pdf.getPage(n);
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + doc.rotation) % 360 });
  const [px, py] = vp.convertToViewportPoint(x, y);
  return { fx: px / vp.width, fy: py / vp.height };
}
