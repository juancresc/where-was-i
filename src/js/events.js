'use strict';
/* ---------- Events ---------- */

$('btn-home-open').onclick = () => $('file-input').click();
$('file-input').onchange = e => { openFiles(e.target.files); e.target.value = ''; };
$('btn-library').onclick = () => showHome(!document.body.classList.contains('show-home'));
$('btn-new-tab').onclick = () => showHome(true);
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
$('btn-note').onmousedown = $('btn-highlight').onmousedown = $('btn-highlight-color').onmousedown = $('highlight-menu').onmousedown = $('selection-menu').onmousedown = e => e.preventDefault(); // keep the text selection
$('btn-note').onclick = () => { useNote(); if (placing) focusReader(); };
$('selection-note').onclick = addNote;
pagesEl.addEventListener('click', placeNote, true);
$('btn-highlight').onclick = () => { useHighlighter(); focusReader(); };
$('selection-highlight').onclick = addHighlight;
document.querySelectorAll('#highlight-menu button').forEach(b => { b.onclick = () => { pickHighlightColor(b.dataset.color); focusReader(); }; });
$('highlight-menu').onbeforetoggle = e => {
  if (e.newState !== 'open') return;
  const box = $('btn-highlight').getBoundingClientRect();
  e.target.style.left = clamp(box.left, 8, innerWidth - 160) + 'px';
  e.target.style.top = box.bottom + 6 + 'px';
};
$('btn-rotate').onclick = rotate;
$('btn-fullscreen').onclick = toggleFullscreen;
$('zoom-input').onfocus = e => e.target.select();
$('zoom-input').onblur = () => { if (S) updateZoomLabel(); };
$('zoom-input').onkeydown = e => {
  if (e.key === 'Enter') { const n = parseFloat(e.target.value.replace(',', '.')); focusReader(); e.target.blur(); if (n > 0) glideZoom(n / 100); }
  if (e.key === 'Escape') { focusReader(); e.target.blur(); }
};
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
  $('selection-menu').hidden = true;
  frame ||= requestAnimationFrame(() => { frame = 0; onScroll(); });
});
let viewerWidth = 0;
new ResizeObserver(() => {
  if (!S?.anchor || !viewer.clientWidth) return;
  // A new height alone, as when a phone hides its address bar, moves nothing unless pages are fitted to it.
  const sameWidth = viewer.clientWidth === viewerWidth;
  viewerWidth = viewer.clientWidth;
  if (sameWidth && settings.layout !== 'single' && S.zoom !== 'page') { onScroll(); return; }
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
// Touch: a swipe turns the page in layouts that show one page or spread at a time.
let swipe = null;
function wireSwipe(target) {
  const passive = { passive: true };
  target.addEventListener('touchstart', e => {
    swipe = null;
    const epub = S?.kind === 'epub', paged = settings.layout === 'single' || epub && settings.layout === 'spread';
    if (!S || !paged || e.touches.length > 1 || placing || visualViewport?.scale > 1.01) return;
    if (e.target.closest?.('.sticky, [data-reader]')) return;
    const { screenX: x, screenY: y } = e.touches[0];
    // Where a zoomed page still has more to show, the swipe only scrolls.
    const edge = side => epub || (side > 0 ? viewer.scrollLeft + viewer.clientWidth >= viewer.scrollWidth - 2 : viewer.scrollLeft <= 1);
    swipe = { x, y, time: e.timeStamp, across: [edge(-1), edge(1)], along: [epub || atEdge(-1), epub || atEdge(1)] };
  }, passive);
  target.addEventListener('touchmove', e => { if (e.touches.length > 1) swipe = null; }, passive);
  target.addEventListener('touchcancel', () => { swipe = null; }, passive);
  target.addEventListener('touchend', e => {
    const from = swipe;
    swipe = null;
    if (!from || !S || e.timeStamp - from.time > 700 || selectedQuote()) return;
    const dx = from.x - e.changedTouches[0].screenX, dy = from.y - e.changedTouches[0].screenY;
    const sideways = Math.abs(dx) > Math.abs(dy), distance = sideways ? dx : dy, direction = Math.sign(distance);
    if (Math.abs(distance) < 50 || Math.abs(distance) < 1.5 * Math.abs(sideways ? dy : dx)) return;
    if (!(sideways ? from.across : from.along)[direction > 0 ? 1 : 0]) return;
    if (S.kind === 'epub') stepReading(direction); else if (sideways) step(direction); else turn(direction);
  }, passive);
}
wireSwipe(viewer);
// Safari's own pinch events.
let gestureStart = 1;
viewer.addEventListener('gesturestart', e => { e.preventDefault(); if (S) gestureStart = zoomFactor(); });
viewer.addEventListener('gesturechange', e => {
  e.preventDefault();
  const box = viewer.getBoundingClientRect();
  setZoom(gestureStart * e.scale, e.clientX - box.left, e.clientY - box.top);
});

pagesEl.addEventListener('pointerdown', e => e.target.closest('.textLayer')?.classList.add('selecting'));
function onPointerUp(e) {
  if (e.target.closest?.('#selection-menu')) return;
  document.querySelectorAll('.textLayer.selecting').forEach(t => t.classList.remove('selecting'));
  if (placing || e.target.closest?.('.sticky, [data-reader]')) return; // these handle their own clicks
  setTimeout(() => {
    // The menu acts on the selected text or, without any, on the highlight that was clicked.
    const q = selectedQuote();
    if (q && highlighting && !e.button) return addHighlight();
    const marked = q || e.button ? null : highlightAt(e), menu = $('selection-menu');
    menu.hidden = !q && !marked;
    if (menu.hidden) return;
    $('selection-highlight').hidden = $('selection-note').hidden = !q;
    $('selection-remove').hidden = !marked;
    $('selection-remove').onclick = () => { menu.hidden = true; removeItem('highlights', marked.id); };
    const { right, bottom } = q ? q.last : marked;
    menu.style.left = clamp(right - 40, 8, innerWidth - menu.offsetWidth - 8) + 'px';
    menu.style.top = clamp(bottom + 6, 8, innerHeight - 44) + 'px';
  });
}
document.addEventListener('pointerup', onPointerUp);

function onKey(e) {
  if ($('dialog').open) return;
  const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
  // Some keyboards need Option or AltGr to type a bracket.
  if ((key === '[' || key === ']') && !e.metaKey && (!e.ctrlKey || e.altKey) && !e.target.closest('input, select, textarea, [popover]')) {
    e.preventDefault();
    return stepTab(key === ']' ? 1 : -1);
  }
  if (mod && !e.altKey) {
    if (key === 'o') { e.preventDefault(); $('file-input').click(); }
    else if (S && (key === '=' || key === '+')) { e.preventDefault(); zoomStep(1); }
    else if (S && key === '-') { e.preventDefault(); zoomStep(-1); }
    else if (S && key === '0') { e.preventDefault(); setZoom('width'); }
    return;
  }
  if (e.altKey || e.target.closest('input, select, textarea, [popover]')) return;
  if (key === 'l') return showHome(!document.body.classList.contains('show-home'));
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
  else if (key === 'n') { e.preventDefault(); useNote(); }
  else if (key === 'h') useHighlighter();
  else if (key === 'escape') { setHighlighter(false); setPlacing(false); }
  else if (key === 's') toggleSidebar();
  else if (key === 'w' && !e.repeat) closeTab(current);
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
  openFiles(e.dataTransfer.files);
});
}
wireDrop(window);

addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', () => { if (document.hidden) savePosition(); });
addEventListener('storage', e => { // changes made in another tab
  if (S && e.key === 'pdfr:doc:' + S.id && getDoc(S.id)) refreshItems();
  if (e.key?.startsWith('pdfr:doc:')) renderRecent();
});
