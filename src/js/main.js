'use strict';
/* ---------- Start ---------- */

applySettings();
document.head.append(el('style', { textContent: Epub.STICKY('.page .sticky') }));
showHighlightColor();
renderPanel();
renderRecent();
restoreTabs();
