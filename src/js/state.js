'use strict';
/* ---------- State ---------- */

const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
const settings = {
  theme: prefersDark ? 'dim' : 'light', layout: 'scroll', cover: true,
  sidebar: innerWidth > 860, tab: 'contents', ...store.get('settings', {}),
};
const saveSettings = () => store.set('settings', settings);

let S = null;         // the open document
let openToken = 0;    // guards against overlapping opens
const views = new Map(); // page number -> rendered page
