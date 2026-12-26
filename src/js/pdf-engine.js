'use strict';
/* ---------- PDF.js, loaded from strings because file:// blocks modules and fetch ---------- */

const blobUrl = src => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
// Runs a file from src/vendor the first time it is needed. The one-file build embeds them in the page instead.
const vendorScripts = {};
function loadVendor(name) {
  return vendorScripts[name] ??= new Promise((resolve, reject) => {
    const embedded = $('vendor-' + name), script = el('script');
    if (embedded) script.textContent = embedded.textContent;
    else {
      script.src = `src/vendor/${name}.js`;
      script.onload = resolve;
      script.onerror = () => { delete vendorScripts[name]; script.remove(); reject(new Error('Could not load ' + script.src)); };
    }
    document.head.append(script);
    if (embedded) resolve();
  });
}

let pdfjs, workerUrl;
async function loadPdfEngine() {
  if (pdfjs) return;
  await loadVendor('pdfjs');
  const { lib, worker } = window.PDFJS_SRC;
  const engine = await import(blobUrl(lib));
  if (pdfjs) return; // another open got here first
  // Used only if startWorker fails; PDF.js then runs on the main thread.
  engine.GlobalWorkerOptions.workerSrc = blobUrl(worker);
  workerUrl = blobUrl(`import(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: 'text/javascript' })))
    .catch(e => setTimeout(() => { throw e; }));`);
  pdfjs = engine;
}

// Chrome refuses module workers on file://, but allows a classic worker that imports a module.
function startWorker() {
  return new Promise(resolve => {
    let port;
    const fail = why => { console.warn('PDF worker unavailable', why); port?.terminate(); resolve(null); };
    try { port = new Worker(workerUrl); } catch (err) { return fail(err); }
    const timer = setTimeout(() => fail('timeout'), 10_000);
    port.onerror = e => { clearTimeout(timer); fail(e.message); };
    port.onmessage = () => { clearTimeout(timer); port.onmessage = port.onerror = null; resolve(port); }; // PDF.js says "ready"
  });
}
async function destroyTask(task, port) {
  try { await task?.destroy(); } catch (err) { console.warn(err); }
  port?.terminate();
}

// Fonts, character maps and image decoders, loaded only when a PDF needs them.
class LocalAssets {
  async fetch({ kind, filename }) {
    const name = { cMapUrl: 'cmaps', standardFontDataUrl: 'fonts', wasmUrl: 'wasm' }[kind];
    await loadVendor(name);
    const pack = window.PDFJS_ASSETS[name];
    if (!pack[filename]) throw new Error('Missing asset ' + filename);
    return Uint8Array.from(atob(pack[filename]), c => c.charCodeAt(0));
  }
}
