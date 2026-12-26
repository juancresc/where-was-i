// Optional: packs the app into one file, dist/where-was-i.html, that works on its own.
// Run: node build.mjs
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const js = s => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

const vendor = ['pdfjs', 'cmaps', 'fonts', 'wasm']
  .map(name => `<script type="text/plain" id="vendor-${name}">${js(read(`src/vendor/${name}.js`))}</script>\n`).join('');
let first = true;
const html = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/, (_, file) => `<style>\n${read(file)}</style>`)
  .replace(/<script src="([^"]+)"[^>]*><\/script>/g, (_, file) => {
    const before = first ? vendor : '';
    first = false;
    return `${before}<script>\n${js(read(file))}</script>`;
  });
if (/<script src=|<link rel="stylesheet"/.test(html.slice(0, html.indexOf('<script'))) || first) throw new Error('index.html was not packed completely');

fs.mkdirSync(new URL('dist/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('dist/where-was-i.html', import.meta.url), html);
console.log('dist/where-was-i.html', (html.length / 1048576).toFixed(1) + ' MB');
