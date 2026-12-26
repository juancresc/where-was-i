'use strict';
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
