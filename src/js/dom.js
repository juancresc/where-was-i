'use strict';
/* ---------- Page elements and small helpers ---------- */

const $ = id => document.getElementById(id);
const viewer = $('viewer'), pagesEl = $('pages');
const PAD = 16, GAP = 12, CSS_UNITS = 96 / 72;
const MIN_ZOOM = 0.25, MAX_ZOOM = 5, MAX_CANVAS_PIXELS = 16_000_000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
function iconButton(name, label, onclick) {
  const b = el('button', { className: 'icon', title: label, onclick }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}
let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}
function loading(message) {
  $('loading').hidden = !message;
  $('loading').textContent = message || '';
}
