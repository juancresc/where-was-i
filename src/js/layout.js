'use strict';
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
  // A page on its own, such as the cover, is sized like half a pair, so the pairs around it fit too.
  if (settings.layout === 'spread' && natural.length === 1 && S.count > 1) natural.push(natural[0]);
  const byWidth = (W - 2 * PAD - GAP * (natural.length - 1)) / natural.reduce((sum, p) => sum + p.w, 0);
  const byHeight = (H - 2 * PAD) / Math.max(...natural.map(p => p.h));
  S.scale = S.zoom === 'width' ? byWidth : S.zoom === 'page' ? Math.min(byWidth, byHeight) : S.zoom * CSS_UNITS;
  S.scale = Math.max(S.scale, 0.05);
  S.fits = S.scale <= byWidth * 1.001;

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
