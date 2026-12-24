// Builds the self-contained index.html from src/. Run: node build.mjs
// One file on purpose: macOS only lets the browser read the file you double-click,
// not its neighbours, when it lives in Documents, Desktop or Downloads.
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL('src/' + f, import.meta.url), 'utf8');
const js = s => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const put = (html, tag, content) => {
  if (html.split(tag).length !== 2) throw new Error('Expected exactly once: ' + tag);
  return html.replace(tag, () => content);
};
let html = read('index.html');
html = put(html, '<link rel="stylesheet" href="style.css">', `<style>\n${read('style.css')}</style>`);
const packs = ['cmaps', 'fonts', 'wasm'].map(name => {
  const src = read(`vendor/${name}.js`);
  const json = src.slice(src.indexOf('={"') + 1, src.lastIndexOf(';'));
  JSON.parse(json);
  return `<script type="application/json" id="pack-${name}">${json}</script>`;
}).join('\n');
html = put(html, '<script src="vendor/pdfjs.js"></script>', `${packs}\n<script>\n${js(read('vendor/pdfjs.js'))}</script>`);
html = put(html, '<script src="epub.js"></script>', `<script>\n${js(read('epub.js'))}</script>`);
html = put(html, '<script src="app.js"></script>', `<script>\n${js(read('app.js'))}</script>`);
fs.writeFileSync(new URL('index.html', import.meta.url), html);
console.log('index.html', (html.length / 1048576).toFixed(1) + ' MB');
