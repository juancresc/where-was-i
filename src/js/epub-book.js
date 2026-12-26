'use strict';
/* EPUB support: unzip, parse and prepare sections here; epub-view.js shows them.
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

return { parse, prepareSection, resolve, isExternal, XLINK, isZip: b => b[0] === 0x50 && b[1] === 0x4b };
})();
