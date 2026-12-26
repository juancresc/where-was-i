'use strict';
/* EPUB support: unzip, parse, and show one section at a time in a locked-down iframe.
   Places are stored as a fraction of a section's text, so they survive changes of
   text size, layout and window size. */
window.Epub = (() => {

const XLINK = 'http://www.w3.org/1999/xlink';
const failure = (code, message) => Object.assign(new Error(message), { code });

/* ---------- Zip ---------- */

function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const stop = Math.max(0, end - 65535);
  while (end >= stop && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < stop) throw failure('invalid', 'Not a zip file');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map(), decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw failure('invalid', 'Damaged zip directory');
    const nameLength = view.getUint16(at + 28, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  async function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
    const data = bytes.subarray(start, start + e.size);
    if (e.method === 0) return data;
    if (e.method !== 8) throw failure('invalid', 'Unsupported compression');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function text(name) {
    const data = await read(name);
    if (!data) return null;
    const utf16 = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8';
    return new TextDecoder(utf16).decode(data);
  }
  return { read, text, has: name => entries.has(name), size: name => entries.get(name)?.size || 0 };
}

/* ---------- Book ---------- */

const parseXml = text => new DOMParser().parseFromString(text, 'application/xml');
const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const isExternal = href => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
// Resolves a link inside the book to { path, id }.
function resolve(href, from) {
  const url = new URL(href, 'http://book/' + from.split('/').map(encodeURIComponent).join('/'));
  const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };
  return { path: decode(url.pathname.slice(1)), id: decode(url.hash.slice(1)) };
}

async function parse(bytes) {
  const zip = unzip(bytes);
  const container = await zip.text('META-INF/container.xml');
  const opfPath = container && all(parseXml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opfText = opfPath && await zip.text(opfPath);
  if (!opfText) throw failure('invalid', 'No book inside');

  // Scrambled fonts are harmless; anything else encrypted means DRM.
  const encryption = await zip.text('META-INF/encryption.xml');
  if (encryption && all(parseXml(encryption), 'EncryptedData').some(d =>
    !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(all(d, 'EncryptionMethod')[0]?.getAttribute('Algorithm') || '')))
    throw failure('drm', 'Protected book');

  const opf = parseXml(opfText);
  const manifest = new Map();
  for (const item of all(opf, 'item')) {
    const href = item.getAttribute('href');
    if (!href || isExternal(href)) continue;
    manifest.set(item.getAttribute('id'), {
      path: resolve(href, opfPath).path, type: item.getAttribute('media-type') || '', properties: item.getAttribute('properties') || '',
    });
  }
  const types = new Map([...manifest.values()].map(i => [i.path, i.type]));
  const sections = all(opf, 'itemref').map(r => manifest.get(r.getAttribute('idref'))?.path).filter(p => p && zip.has(p));
  if (!sections.length) throw failure('invalid', 'The book is empty');

  let toc = [];
  try { toc = await readToc(zip, manifest, opf); } catch (err) { console.warn('Table of contents', err); }
  const titles = new Map();
  (function walk(items) {
    for (const i of items) {
      const n = i.dest ? sections.indexOf(i.dest.path) + 1 : 0;
      if (n && !titles.has(n)) titles.set(n, i.title);
      walk(i.items);
    }
  })(toc);

  const urls = new Map();
  async function url(path) {
    if (!urls.has(path)) {
      const data = await zip.read(path);
      urls.set(path, data && URL.createObjectURL(new Blob([data], { type: types.get(path) || '' })));
    }
    return urls.get(path);
  }
  const clean = s => s?.replace(/\s+/g, ' ').trim() || '';
  return {
    zip, sections, toc, titles, url,
    title: clean(all(opf, 'title')[0]?.textContent),
    destroy() { for (const u of urls.values()) if (u) URL.revokeObjectURL(u); urls.clear(); },
  };
}

async function readToc(zip, manifest, opf) {
  const clean = s => s?.replace(/\s+/g, ' ').trim() || 'Untitled';
  const items = [...manifest.values()];
  const child = (node, name) => [...node.children].find(c => c.localName === name);
  const nav = items.find(i => i.properties.split(/\s+/).includes('nav'));
  if (nav) {
    const doc = parseXml(await zip.text(nav.path));
    const navs = all(doc, 'nav');
    const root = navs.find(n => /\btoc\b/.test(n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || n.getAttribute('epub:type') || '')) || navs[0];
    const list = ol => !ol ? [] : [...ol.children].filter(c => c.localName === 'li').map(li => {
      const a = child(li, 'a'), href = a?.getAttribute('href');
      return { title: clean((a || child(li, 'span'))?.textContent), dest: href && !isExternal(href) ? resolve(href, nav.path) : null, items: list(child(li, 'ol')) };
    });
    const found = root ? list(all(root, 'ol')[0]) : [];
    if (found.length) return found;
  }
  const ncx = manifest.get(all(opf, 'spine')[0]?.getAttribute('toc')) || items.find(i => i.type === 'application/x-dtbncx+xml');
  if (!ncx) return [];
  const points = node => [...node.children].filter(c => c.localName === 'navPoint').map(p => {
    const src = child(p, 'content')?.getAttribute('src');
    return { title: clean(child(p, 'navLabel')?.textContent), dest: src ? resolve(src, ncx.path) : null, items: points(p) };
  });
  const map = all(parseXml(await zip.text(ncx.path)), 'navMap')[0];
  return map ? points(map) : [];
}

/* ---------- Preparing a section ---------- */

async function replaceAsync(text, pattern, fn) {
  const parts = await Promise.all([...text.matchAll(pattern)].map(m => fn(...m)));
  return text.replace(pattern, () => parts.shift());
}
async function prepareCss(book, css, from, depth = 0) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  css = await replaceAsync(css, /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?([^;]*);/gi, async (_, href, media) => {
    if (isExternal(href) || depth > 4) return '';
    const { path } = resolve(href, from), text = await book.zip.text(path);
    if (!text) return '';
    const inner = await prepareCss(book, text, path, depth + 1);
    return media.trim() ? `@media ${media} {${inner}}` : inner;
  });
  css = await replaceAsync(css, /url\(\s*(["']?)(.*?)\1\s*\)/gi, async (whole, _, href) => {
    if (/^(data|blob):/i.test(href)) return whole;
    if (isExternal(href) || href.startsWith('#')) return href.startsWith('#') ? whole : 'url("")';
    return `url("${await book.url(resolve(href, from).path) || ''}")`;
  });
  // Fixed font sizes would ignore the reader's text size.
  return css.replace(/(font-size\s*:\s*)([\d.]+)(px|pt)/gi, (_, p, n, unit) => `${p}${(n / (unit.toLowerCase() === 'px' ? 16 : 12)).toFixed(3)}rem`);
}
async function prepareSection(book, path) {
  const text = await book.zip.text(path);
  let doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  if (doc.querySelector('parsererror') || !doc.querySelector('body')) doc = new DOMParser().parseFromString(text, 'text/html');

  doc.querySelectorAll('script, iframe, object, embed, base, meta, form[action], link:not([rel~=stylesheet])').forEach(e => {
    if (e.localName === 'form') e.removeAttribute('action'); else e.remove();
  });
  const styles = [];
  for (const node of doc.querySelectorAll('link[rel~=stylesheet], style')) {
    let css = '', from = path;
    if (node.localName === 'style') css = node.textContent;
    else {
      const href = node.getAttribute('href');
      if (href && !isExternal(href) && !/alternate/.test(node.getAttribute('rel'))) { from = resolve(href, path).path; css = await book.zip.text(from) || ''; }
    }
    styles.push(await prepareCss(book, css, from));
    node.remove();
  }
  for (const node of doc.querySelectorAll('*')) {
    for (const a of [...node.attributes]) if (/^on/i.test(a.name)) node.removeAttribute(a.name);
    if (node.hasAttribute('style')) node.setAttribute('style', await prepareCss(book, node.getAttribute('style'), path));
    if (node.localName === 'a') continue;
    node.removeAttribute('srcset');
    for (const [ns, name] of [[null, 'src'], [null, 'poster'], [null, 'href'], [XLINK, 'href']]) {
      const value = node.getAttributeNS(ns, name);
      if (!value || value.startsWith('#') || /^data:/i.test(value)) continue;
      const local = isExternal(value) ? null : await book.url(resolve(value, path).path);
      if (local) node.setAttributeNS(ns, name, local); else node.removeAttributeNS(ns, name);
    }
  }
  return { doc, styles };
}

/* ---------- View ---------- */

const COLORS = {
  light: { page: '#ffffff', text: '#1d1f21' },
  sepia: { page: '#f6ecd6', text: '#3c3022', link: '#7c4a1c', force: true },
  dim: { page: '#ffffff', text: '#1d1f21' },
  code: { page: '#1e1e1e', text: '#d4d4d4', link: '#4daafc', force: true, dark: true },
  dark: { page: '#141414', text: '#e0e0e0', link: '#6cc5ab', force: true, dark: true },
};
// No scripts, no network: only this book's own images, fonts and styles.
const POLICY = "default-src 'none'; img-src blob: data:; media-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'";
const TOP = 24; // a line this close to the top edge counts as the first visible one

function createView(host, book, hooks) {
  let style = { theme: 'light', layout: 'scroll', zoom: 1 };
  let frame = null, doc = null, body = null, styleNode = null;
  let section = 0, token = 0;
  let nodes = [], total = 0;       // text nodes with their starting offsets
  let turned = 0, pageCount = 1;   // paged layouts
  let held = null;                 // the exact place asked for, until the reader moves

  const paged = () => style.layout !== 'scroll';
  const scroller = () => doc.scrollingElement || doc.documentElement;
  const W = () => frame.clientWidth, H = () => frame.clientHeight;

  function css() {
    const c = COLORS[style.theme] || COLORS.light;
    const columns = style.layout === 'spread' && W() >= 700 ? 2 : 1;
    const side = Math.max(24, (W() / columns - 720) / 2), columnWidth = W() / columns - 2 * side;
    return `
      html { font-size: ${18 * style.zoom}px !important; background: ${c.page} !important; color-scheme: ${c.dark ? 'dark' : 'light'}; margin: 0 !important; padding: 0 !important; ${paged() ? 'overflow: hidden !important; height: 100% !important;' : 'overflow-x: hidden; overflow-y: auto;'} }
      body { position: relative !important; box-sizing: border-box !important; margin: 0 auto !important; line-height: 1.6; overflow-wrap: break-word; color: ${c.text}; font-family: Georgia, "Times New Roman", serif;
        ${paged()
          ? `width: ${W()}px !important; max-width: none !important; height: ${H()}px !important; min-height: 0 !important; padding: 36px ${side}px !important; column-width: ${columnWidth}px !important; column-count: ${columns} !important; column-gap: ${2 * side}px !important; column-fill: auto !important; overflow: visible !important;`
          : 'width: auto !important; max-width: 768px !important; height: auto !important; min-height: 100vh; padding: 36px 24px 48px !important;'} }
      img, svg, video { max-width: 100% !important; max-height: ${H() - 80}px !important; break-inside: avoid; }
      img { height: auto; object-fit: contain; }
      pre { white-space: pre-wrap; } table { max-width: 100%; }
      a { color: ${c.link || '#1f5fbf'}; }
      ${c.force ? `body, body *:not([data-reader], [data-reader] *) { color: ${c.text} !important; background-color: transparent !important; border-color: color-mix(in srgb, currentColor 40%, transparent) !important; }
      body a[href], body a[href] * { color: ${c.link} !important; }` : ''}
      ::selection { background: rgb(40 120 230 / .35); }
      button[data-reader] { all: initial; cursor: pointer; box-sizing: border-box; font: 14px system-ui, sans-serif; }
      button[data-reader]:focus-visible { outline: 2px solid ${c.link || '#1f5fbf'}; }
      button[data-reader=next] { display: ${paged() ? 'none' : 'block'}; margin: 56px auto 0; padding: 9px 16px; border-radius: 6px; color: ${c.text}; border: 1px solid color-mix(in srgb, ${c.text} 35%, transparent); }
      button[data-reader=pin] { position: absolute; z-index: 9; width: 22px; height: 22px; border-radius: 6px; background: #eda83b; color: #1f1503; text-align: center; line-height: 22px; box-shadow: 0 1px 3px rgb(0 0 0 / .35); }`;
  }

  /* Text offsets */
  function indexText() {
    nodes = []; total = 0;
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT, n =>
      n.parentElement.closest('[data-reader], style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data.trim()) nodes.push({ node, start: total });
      total += node.length;
    }
  }
  function rectOf(node, from, to) {
    const range = doc.createRange();
    range.setStart(node, from); range.setEnd(node, to);
    return range.getBoundingClientRect();
  }
  // Offset of the first character for which passed(rect) is true. Text runs in reading order, so search by halves.
  function firstOffset(passed) {
    let lo = 0, hi = nodes.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (passed(rectOf(nodes[mid].node, 0, nodes[mid].node.length))) hi = mid; else lo = mid + 1; }
    if (lo === nodes.length) return total;
    const { node, start } = nodes[lo];
    let a = 0, b = node.length - 1;
    while (a < b) {
      const mid = (a + b) >> 1, r = rectOf(node, mid, mid + 1);
      if (passed(r)) b = mid; else a = mid + 1;
    }
    return start + a;
  }
  const scrollFraction = () => paged() ? turned / pageCount : scroller().scrollTop / Math.max(1, scroller().scrollHeight);
  function position() {
    if (held != null) return held;
    if (!total) return scrollFraction();
    return firstOffset(paged() ? r => r.right > 1 : r => r.bottom > TOP - 4) / total;
  }
  function visibleEnd() {
    if (!total) return 1;
    return firstOffset(paged() ? r => r.right > W() + 1 : r => r.bottom > H()) / total;
  }
  function rectAt(fraction) {
    if (!nodes.length) return null;
    const offset = Math.min(Math.round(fraction * total), total - 1);
    let i = nodes.findLastIndex(n => n.start <= offset);
    if (i < 0) i = 0;
    for (let at = Math.max(0, offset - nodes[i].start); i < nodes.length; i++, at = 0) {
      const { node } = nodes[i];
      for (; at < node.length; at++) { const r = rectOf(node, at, at + 1); if (r.width || r.height) return r; }
    }
    return null;
  }

  /* Moving */
  function setPage(n) {
    turned = Math.min(Math.max(n, 0), pageCount - 1);
    body.style.setProperty('transform', `translateX(${-turned * W()}px)`, 'important');
    scroller().scrollLeft = scroller().scrollTop = 0;
  }
  function moveToRect(rect) {
    if (paged()) setPage(turned + Math.floor((rect.left + 1) / W()));
    else scroller().scrollTop += rect.top - TOP;
  }
  function moveTo(place) {
    if (place === 'end') { paged() ? setPage(pageCount - 1) : scroller().scrollTop = scroller().scrollHeight; held = null; return; }
    if (typeof place === 'object') {
      const target = place.id && (doc.getElementById(place.id) || doc.getElementsByName(place.id)[0]);
      if (target) { moveToRect(target.getBoundingClientRect()); held = null; return; }
      place = 0;
    }
    const rect = place > 0 ? total ? rectAt(place) : { left: place * pageCount * W() - turned * W(), top: place * scroller().scrollHeight - scroller().scrollTop + TOP } : null;
    if (rect) moveToRect(rect); else if (paged()) setPage(0); else scroller().scrollTop = 0;
    held = place;
  }
  function layout(place) {
    styleNode.textContent = css();
    if (paged()) {
      body.style.setProperty('transform', 'none', 'important');
      turned = 0;
      pageCount = Math.max(1, Math.ceil((doc.documentElement.scrollWidth - 30) / W()));
    } else { body.style.removeProperty('transform'); }
    moveTo(place);
    drawPins();
    lastScroll = scroller().scrollTop;
  }
  let lastScroll = 0;
  function moved() { hooks.onMove(section, position()); }

  /* Notes */
  let notes = [];
  function drawPins() {
    if (!doc) return;
    body.querySelectorAll('[data-reader=pin]').forEach(p => p.remove());
    const box = body.getBoundingClientRect();
    for (const note of notes) {
      const r = rectAt(note.at[1]) || { left: 0, top: box.top + 40 };
      const pin = doc.createElement('button');
      pin.dataset.reader = 'pin';
      pin.textContent = '✎';
      pin.title = note.text || note.quote;
      pin.setAttribute('aria-label', 'Open note');
      const column = paged() ? W() / (style.layout === 'spread' && W() >= 700 ? 2 : 1) : box.width;
      const left = paged() ? Math.floor((r.left - box.left) / column) * column : 0;
      pin.style.left = left + 1 + 'px';
      pin.style.top = r.top - box.top + 'px';
      pin.onclick = () => hooks.onNote(note);
      body.append(pin);
    }
  }

  async function show(n, place = 0) {
    if (n === section && doc) { moveTo(place); lastScroll = scroller().scrollTop; moved(); return; }
    const mine = ++token;
    const prepared = await prepareSection(book, book.sections[n - 1]);
    if (mine !== token) return;

    const next = document.createElement('iframe');
    next.title = 'Book';
    next.sandbox = 'allow-same-origin';
    next.srcdoc = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"></head><body></body></html>`;
    next.style.visibility = 'hidden';
    const loaded = new Promise(r => { next.onload = r; });
    host.append(next);
    await loaded;
    if (mine !== token) { next.remove(); return; }

    const d = next.contentDocument, source = prepared.doc;
    for (const name of ['lang', 'dir', 'class']) {
      const v = source.documentElement.getAttribute(name) || (name === 'lang' && source.documentElement.getAttribute('xml:lang'));
      if (v) d.documentElement.setAttribute(name, v);
    }
    for (const text of prepared.styles) { const s = d.createElement('style'); s.textContent = text; d.head.append(s); }
    const sheet = d.createElement('style');
    d.head.append(sheet);
    const from = source.querySelector('body') || source.documentElement;
    for (const a of from.attributes) if (/^(id|class|lang|dir|style)$/.test(a.name)) d.body.setAttribute(a.name, a.value);
    d.body.append(...[...from.childNodes].map(c => d.importNode(c, true)));
    if (n < book.sections.length) {
      const button = d.createElement('button');
      button.dataset.reader = 'next';
      button.textContent = `Next: ${book.titles.get(n + 1) || 'continue reading'}`;
      button.onclick = () => hooks.onNext();
      d.body.append(button);
    }

    // Pictures and fonts change the layout, so wait for them (briefly) before finding the place.
    const ready = Promise.allSettled([...[...d.images].map(i => i.decode()), d.fonts.ready]);
    await Promise.race([ready, new Promise(r => setTimeout(r, 3000))]);
    if (mine !== token) { next.remove(); return; }

    frame?.remove();
    frame = next; doc = d; body = d.body; styleNode = sheet; section = n;
    notes = hooks.notesFor(n);
    indexText();
    layout(place);
    listen();
    frame.style.visibility = '';
    if (!document.activeElement || document.activeElement === document.body) focus();
    moved();
  }

  function listen() {
    let waiting = 0;
    doc.addEventListener('scroll', () => {
      waiting ||= requestAnimationFrame(() => {
        waiting = 0;
        if (!doc) return;
        if (paged()) { scroller().scrollLeft = scroller().scrollTop = 0; return; }
        if (Math.abs(scroller().scrollTop - lastScroll) > 2) held = null;
        lastScroll = scroller().scrollTop;
        hooks.onScroll();
        moved();
      });
    });
    doc.addEventListener('click', e => {
      const a = e.target.closest?.('a');
      const href = a && (a.getAttribute('href') || a.getAttributeNS(XLINK, 'href'));
      if (!href) return;
      e.preventDefault();
      if (/^(https?|mailto):/i.test(href)) window.open(href, '_blank', 'noopener');
      else if (!isExternal(href)) hooks.onLink(resolve(href, book.sections[section - 1]));
    });
    doc.addEventListener('keydown', hooks.onKey);
    doc.addEventListener('wheel', hooks.onWheel, { passive: false });
    doc.addEventListener('pointerup', hooks.onPointerUp);
    hooks.wireDrop(doc);
  }
  function focus() { frame?.contentWindow.focus(); }

  let resizeTimer;
  const observer = new ResizeObserver(() => {
    if (!doc || !host.clientWidth) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (doc && host.clientWidth) { layout(position()); moved(); } }, 60);
  });
  observer.observe(host);

  return {
    show, focus, position, visibleEnd,
    scroller: () => doc && scroller(),
    atEdge(direction) {
      if (paged()) return direction > 0 ? turned >= pageCount - 1 : turned <= 0;
      const s = scroller();
      return direction > 0 ? s.scrollTop + H() >= s.scrollHeight - 2 : s.scrollTop <= 1;
    },
    // Turns a page inside this section. False when there is none left.
    turn(direction) {
      if (!doc || !paged() || this.atEdge(direction)) return false;
      held = null;
      setPage(turned + direction);
      moved();
      return true;
    },
    setStyle(change) {
      const place = doc ? position() : 0;
      style = { ...style, ...change };
      if (doc) { layout(place); moved(); }
    },
    setNotes(list) { notes = list; drawPins(); },
    selection() {
      const s = doc?.getSelection();
      if (!s?.rangeCount || s.isCollapsed) return null;
      const range = s.getRangeAt(0), text = s.toString().replace(/\s+/g, ' ').trim();
      const rects = [...range.getClientRects()].filter(r => r.width && r.height);
      if (!text || !rects.length) return null;
      const entry = nodes.find(n => n.node === range.startContainer) || nodes.find(n => range.comparePoint(n.node, 0) >= 0);
      const offset = entry ? entry.start + (entry.node === range.startContainer ? range.startOffset : 0) : 0;
      const box = frame.getBoundingClientRect(), last = rects.at(-1);
      return { page: section, text, fraction: total ? offset / total : 0, last: { right: last.right + box.left, bottom: last.bottom + box.top } };
    },
    clearSelection() { doc?.getSelection()?.removeAllRanges(); },
    destroy() { token++; observer.disconnect(); clearTimeout(resizeTimer); frame?.remove(); frame = doc = null; host.replaceChildren(); book.destroy(); },
  };
}

return { parse, createView, isZip: b => b[0] === 0x50 && b[1] === 0x4b };
})();
