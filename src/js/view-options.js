'use strict';
/* ---------- Zoom, view options ---------- */

const zoomFactor = () => S.kind === 'epub' ? S.zoom : S.scale / CSS_UNITS;
function setZoom(zoom, cx = midX(), cy = 0) {
  if (!S) return;
  zoomGlide = null;
  if (S.kind === 'epub') {
    S.zoom = typeof zoom === 'number' ? clamp(zoom, 0.5, 3) : 1;
    S.view?.setStyle({ zoom: S.zoom });
    updateZoomLabel();
    return;
  }
  const anchor = anchorAt(cx, cy);
  if (typeof zoom === 'number') zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const page = S.page;
  stretch();
  S.zoom = zoom;
  relayout(anchor, cx, cy);
  if (zoom === 'page') goTo(page);
  else if (cy === 0 && S.page !== page) { setPin(page); updateChrome(); }
}
// Stretches what's already drawn while zooming; it is redrawn sharply once the zoom settles.
function stretch() {
  zooming = true;
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => { zooming = false; pump(); }, 140);
}
let zoomGlide = null; // the smooth zoom in progress
function glideZoom(target) {
  if (!S) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (S.kind === 'epub' || calm) {
    setZoom(target);
    // Text moves to new lines as it grows, so an EPUB fades to the new size instead.
    if (!calm) $('book').animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    return;
  }
  target = clamp(target, MIN_ZOOM, MAX_ZOOM);
  const doc = S, page = S.page, from = zoomFactor(), anchor = anchorAt(midX(), 0), start = performance.now();
  const mine = zoomGlide = { target };
  const tick = now => {
    if (zoomGlide !== mine || S !== doc) return;
    const t = clamp((now - start) / 240, 0, 1);
    stretch();
    S.zoom = t < 1 ? from * (target / from) ** (1 - (1 - t) ** 3) : target;
    relayout(anchor);
    if (S.page !== page) { setPin(page); updateChrome(); }
    if (t < 1) requestAnimationFrame(tick); else zoomGlide = null;
  };
  requestAnimationFrame(tick);
}
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
function zoomStep(direction) {
  if (!S) return;
  const z = zoomGlide?.target ?? zoomFactor(); // quick clicks add up
  const next = direction > 0 ? ZOOM_STEPS.find(s => s > z * 1.01) : ZOOM_STEPS.findLast(s => s < z * 0.99);
  if (next) glideZoom(next);
}
function updateZoomLabel() {
  const select = $('zoom'), value = String(S.zoom);
  if ([...select.options].some(o => o.value === value)) { select.value = value; }
  else { $('zoom-custom').textContent = Math.round(S.zoom * 100) + '%'; select.value = 'custom'; }
  if (document.activeElement !== $('zoom-input')) $('zoom-input').value = Math.round(zoomFactor() * 100) + '%';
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
// Changes a view setting without moving the reader: the page being read keeps its place on the screen.
function keepPlace(change) {
  const { layout, cover } = settings, pdf = S?.kind === 'pdf';
  const page = S?.page, at = pdf && placeOnScreen(page);
  change();
  applySettings();
  saveSettings();
  if (!S) return;
  if (!pdf) { S.view?.setStyle({ theme: settings.theme, layout: settings.layout }); updateChrome(); return; }
  if (layout === settings.layout && cover === settings.cover) return; // colors need no new layout
  const place = () => { relayout({ page, fx: 0.5, fy: at.fy }, midX(), at.y); setPin(page); };
  if (layout === 'spread' && settings.layout !== 'spread' && S.zoomBefore && S.zoom === 'width') S.zoom = S.zoomBefore;
  if (layout !== settings.layout) S.zoomBefore = null;
  place();
  // Two pages that don't fit side by side would look like one, so fit them, and undo that afterwards.
  if (layout !== 'spread' && settings.layout === 'spread' && !S.fits) { S.zoomBefore = S.zoom; S.zoom = 'width'; place(); }
  updateChrome();
}
// The line of the page at the top of the screen or, if the page starts lower down, how far down it starts.
function placeOnScreen(page) {
  const r = S.rects[page - 1], above = viewer.scrollTop - r.y;
  return above > 0 ? { fy: above / r.h, y: 0 } : { fy: 0, y: -above };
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
