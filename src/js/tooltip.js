'use strict';
/* ---------- Tooltips: a quicker, clearer version of title, with the shortcut from data-key ---------- */

let tipFor = null, tipText = '', tipTimer, tipHiddenAt = 0;
function showTip(target) {
  if (target === tipFor) return;
  hideTip();
  if (!target?.title) return;
  tipFor = target;
  tipText = target.title;
  target.removeAttribute('title'); // or the browser would show its own as well
  // Moving along a row of buttons shows the next one at once.
  tipTimer = setTimeout(() => {
    if (!target.isConnected) return hideTip();
    const tip = $('tooltip'), keys = (target.dataset.key || '').split(' ').filter(Boolean);
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    tip.replaceChildren(el('span', { textContent: tipText }), ...keys.map(k => el('kbd', { textContent: k === 'Mod' ? mac ? '⌘' : 'Ctrl' : k })));
    tip.showPopover();
    const box = target.getBoundingClientRect(), below = box.bottom + 6;
    tip.style.left = clamp(box.left + box.width / 2 - tip.offsetWidth / 2, 6, innerWidth - tip.offsetWidth - 6) + 'px';
    tip.style.top = (below + tip.offsetHeight > innerHeight - 6 ? box.top - tip.offsetHeight - 6 : below) + 'px';
  }, performance.now() - tipHiddenAt < 300 ? 0 : 350);
}
function hideTip() {
  clearTimeout(tipTimer);
  if (!tipFor) return;
  if (!tipFor.title) tipFor.title = tipText;
  tipFor = null;
  if ($('tooltip').matches(':popover-open')) { $('tooltip').hidePopover(); tipHiddenAt = performance.now(); }
}
const tipTarget = e => e.target.closest?.('[title]:not(iframe)') ?? (tipFor?.contains(e.target) ? tipFor : null);
document.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') showTip(tipTarget(e)); });
document.documentElement.addEventListener('pointerleave', hideTip);
document.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) showTip(tipTarget(e)); });
document.addEventListener('focusout', hideTip);
for (const type of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(type, hideTip, { capture: true, passive: true });
addEventListener('blur', hideTip); // such as when the pointer moves into an EPUB and it takes focus
