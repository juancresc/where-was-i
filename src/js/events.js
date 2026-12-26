'use strict';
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
$('btn-back').onclick = () => readOn(-1);
$('btn-continue').onclick = () => readOn(1);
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
  const turned = step(direction);
  if (turned && direction < 0) { const p = S.page; viewer.scrollTop = viewer.scrollHeight; setPin(p); onScroll(); }
  return turned;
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
  if (key === ' ' && !onButton) { e.preventDefault(); readOn(e.shiftKey ? -1 : 1, e.repeat); return; }
  if (S.kind === 'epub') {
    const paged = settings.layout !== 'scroll';
    const down = key === 'pagedown' || key === 'arrowdown';
    const up = key === 'pageup' || key === 'arrowup';
    if ((down || up) && (paged || S.view?.atEdge(down ? 1 : -1))) { e.preventDefault(); if (!e.repeat || paged) stepReading(down ? 1 : -1); return; }
  }
  if (key === 'arrowright' && !wide) { e.preventDefault(); step(1); }
  else if (key === 'arrowleft' && !wide) { e.preventDefault(); step(-1); }
  else if (key === 'home') { e.preventDefault(); goTo(1); }
  else if (key === 'end') { e.preventDefault(); goTo(S.count); }
  else if (single && (key === 'pagedown' || key === 'arrowdown') && atEdge(1)) { e.preventDefault(); turn(1); }
  else if (single && (key === 'pageup' || key === 'arrowup') && atEdge(-1)) { e.preventDefault(); turn(-1); }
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
