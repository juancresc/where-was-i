'use strict';
/* ---------- Storage ----------
   localStorage: settings, reading positions, notes, bookmarks. It is synchronous,
   so a position can still be saved while the tab is closing.
   IndexedDB: the PDF files themselves. */

const store = {
  get(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem('pdfr:' + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('pdfr:' + key, JSON.stringify(value)); return true; }
    catch { toast('Could not save. The browser’s storage is full or blocked.'); return false; }
  },
  remove(key) { try { localStorage.removeItem('pdfr:' + key); } catch {} },
  docs() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('pdfr:doc:')) { const d = getDoc(key.slice(9)); if (d) out.push(d); }
      }
    } catch {}
    return out;
  },
};
function getDoc(id) {
  const doc = store.get('doc:' + id);
  if (doc) doc.highlights ??= []; // saved before there were highlights
  return doc;
}
// Always re-read before changing, so two tabs on the same PDF don't overwrite each other.
function updateDoc(id, change) {
  const doc = getDoc(id) || { id, name: 'Untitled.pdf', pages: 0, bookmarks: [], notes: [], highlights: [] };
  change(doc);
  return store.set('doc:' + id, doc);
}

let dbPromise;
function db() {
  return dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('pdf-readit', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
}
async function files(mode, action) {
  const tx = (await db()).transaction('files', mode);
  return new Promise((resolve, reject) => {
    const req = action(tx.objectStore('files'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error || req.error);
  });
}

// Identifies a PDF by content, so a renamed or moved file keeps its notes. (cyrb53)
function hashBytes(bytes) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 2654435761);
    b = Math.imul(b ^ bytes[i], 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0') + '-' + bytes.length.toString(36);
}
