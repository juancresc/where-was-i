'use strict';
/* ---------- Start ---------- */

applySettings();
renderPanel();
renderRecent();
const last = store.get('last');
if (last && getDoc(last)) openRecent(last);
