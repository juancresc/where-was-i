'use strict';
/* ---------- Moving through the book ---------- */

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

/* ---------- Continue reading, or go back: scroll almost a screen, then move to the next or previous page or section ---------- */

const OVERLAP = 0.15; // share of the screen that stays visible, so you don't lose your line
let glide = null;     // the scroll in progress
function glideTo(box, target) {
  const jump = top => box.scrollTo({ top, behavior: 'instant' });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return jump(target);
  // Start gently from rest; when already moving, keep going.
  const ease = glide?.box === box ? t => 1 - (1 - t) ** 3 : t => (1 - Math.cos(Math.PI * t)) / 2;
  const mine = glide = { box, target }, from = box.scrollTop, start = performance.now();
  let last = from;
  const tick = now => {
    if (glide !== mine) return;
    // Stop if something else scrolled, such as the reader's trackpad.
    if (Math.abs(box.scrollTop - last) > 1) { glide = null; return; }
    const t = clamp((now - start) / 700, 0, 1);
    jump(from + (target - from) * ease(t));
    last = box.scrollTop;
    if (t < 1) requestAnimationFrame(tick); else glide = null;
  };
  requestAnimationFrame(tick);
}
function readOn(direction, repeat = false) {
  if (!S) return;
  const epub = S.kind === 'epub';
  const end = () => toast(direction > 0 ? 'You’ve reached the end.' : 'This is the beginning.');
  if (epub && settings.layout !== 'scroll') { if (!step(direction)) end(); return; }
  const box = epub ? S.view?.scroller() : viewer;
  if (!box) return;
  const bottom = box.scrollHeight - box.clientHeight;
  const left = direction > 0 ? bottom - box.scrollTop : box.scrollTop;
  if (left > PAD) {
    const moving = glide?.box === box;
    if (moving && repeat) return;
    const from = moving ? glide.target : box.scrollTop;
    glideTo(box, clamp(from + direction * box.clientHeight * (1 - OVERLAP), 0, bottom));
  } else if (!repeat) {
    glide = null;
    // Going back lands at the end of the previous page or section.
    if (epub) { if (S.page + direction < 1 || S.page + direction > S.count) end(); else stepReading(direction); }
    else if (settings.layout !== 'single' || !turn(direction)) end();
  }
}
