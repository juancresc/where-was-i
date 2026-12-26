'use strict';
/* ---------- State ---------- */

const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
const settings = {
  theme: prefersDark ? 'dim' : 'light', layout: 'scroll', cover: true,
  sidebar: innerWidth > 860, tab: 'contents', highlight: 'yellow', ...store.get('settings', {}),
};
const saveSettings = () => store.set('settings', settings);

let S = null;         // the document in the visible tab
let highlighting = false; // the highlighter is on: selecting text highlights it
let placing = false;      // the next click on the page places a note
let openToken = 0;    // guards against overlapping opens
const views = new Map(); // page number -> rendered page
