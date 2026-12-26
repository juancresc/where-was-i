'use strict';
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
  const place = { page: S.page, anchor: S.anchor, zoom: S.zoom, rotation: S.rotation, progress: progress() };
  current.place = place;
  current.at = placeName(S.page);
  saveTabs();
  labelTabs();
  // The book's own place follows the tab the reader last moved in, not one that was only looked at.
  if (hasMoved() || !store.get('pos:' + S.id)) store.set('pos:' + S.id, place);
}
function markStart() { S.start = { page: S.page, fy: S.anchor?.fy, zoom: S.zoom, rotation: S.rotation }; }
function hasMoved() {
  if (S.moved || !S.start) return !!S.moved;
  const { page, fy, zoom, rotation } = S.start;
  // Laying a PDF out again, such as after resizing the window, shifts it by a few pixels.
  const slack = S.kind === 'epub' ? 1e-6 : 0.02;
  return S.moved = page !== S.page || zoom !== S.zoom || rotation !== S.rotation || Math.abs(fy - S.anchor.fy) > slack;
}
// How far through the book you are, from 0 to 1.
function progress() {
  if (S.kind !== 'epub') return S.page / S.count;
  if (S.page === S.count && S.view?.atEdge(1)) return 1;
  const sum = list => list.reduce((a, b) => a + b, 0);
  return (sum(S.sizes.slice(0, S.page - 1)) + S.anchor.fy * S.sizes[S.page - 1]) / (sum(S.sizes) || 1);
}
function savePositionSoon() { saveTimer ??= setTimeout(savePosition, 300); }
