'use strict';
/* ---------- Recent ---------- */

function showHome(show) {
  document.body.classList.toggle('show-home', show);
  if (show || !S) { savePosition(); renderRecent(); }
}
function renderRecent() {
  const docs = store.docs().filter(d => d.openedAt && !d.hidden).sort((a, b) => b.openedAt - a.openedAt);
  $('recent-empty').hidden = docs.length > 0;
  $('recent-list').hidden = !docs.length;
  $('recent-list').replaceChildren(...docs.map(d => {
    const pos = store.get('pos:' + d.id) ?? {}, page = pos.page ?? 1, epub = d.kind === 'epub';
    const read = epub ? pos.progress ?? 0 : page / (d.pages || 1);
    const count = (n, word) => n ? ` · ${n} ${word}${n > 1 ? 's' : ''}` : '';
    const opened = new Date(d.openedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return el('li', {},
      el('button', { className: 'go', onclick: () => S?.id === d.id ? showHome(false) : openRecent(d.id) },
        el('span', { className: 'name', textContent: d.name }),
        el('span', { className: 'meta', textContent: `${epub ? `EPUB · ${Math.round(read * 100)}% read` : `PDF · Page ${page} of ${d.pages}`} · ${opened} · ${(d.size / 1048576).toFixed(1)} MB${count(d.notes.length, 'note')}${count(d.bookmarks.length, 'bookmark')}` }),
        el('progress', { max: 1, value: read })),
      iconButton('close', `Remove ${d.name} from recent`, () => removeRecent(d)));
  }));
}
async function removeRecent(d) {
  if (S?.id === d.id) {
    closeDoc();
    document.body.classList.add('no-doc');
    document.title = 'Where Was I?';
  }
  if (store.get('last') === d.id) store.remove('last');
  try { await files('readwrite', s => s.delete(d.id)); } catch (err) { console.warn(err); }
  const latest = getDoc(d.id);
  if (latest && latest.notes.length + latest.bookmarks.length) {
    updateDoc(d.id, x => { x.hidden = true; });
    toast('Removed. Its notes and bookmarks are kept, and come back if you open the file again.');
  } else {
    store.remove('doc:' + d.id);
    store.remove('pos:' + d.id);
    toast('Removed from recent.');
  }
  renderRecent();
}

function exportData() {
  const docs = store.docs().filter(d => d.notes.length + d.bookmarks.length)
    .map(({ id, name, pages, notes, bookmarks }) => ({ id, name, pages, notes, bookmarks }));
  if (!docs.length) return toast('There are no notes or bookmarks to export yet.');
  const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'pdf-readit', version: 1, docs }, null, 2)], { type: 'application/json' }));
  el('a', { href: url, download: `where-was-i-notes-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'pdf-readit' || !Array.isArray(data.docs)) throw new Error('wrong format');
    const page = x => Number.isInteger(x.page) && x.page > 0 && typeof x.id === 'string';
    const time = x => ({ created: +x.created || 0, updated: +x.updated || 0 });
    const merge = (mine, theirs) => {
      const all = new Map(mine.map(x => [x.id, x]));
      for (const x of theirs) if (!all.has(x.id) || all.get(x.id).updated < x.updated) all.set(x.id, x);
      return [...all.values()];
    };
    let count = 0;
    for (const d of data.docs) {
      if (typeof d.id !== 'string') continue;
      const notes = (d.notes || []).filter(x => page(x) && Array.isArray(x.at) && x.at.length === 2 && x.at.every(Number.isFinite))
        .map(x => ({ id: x.id, page: x.page, at: x.at, quote: String(x.quote || ''), text: String(x.text || ''), ...time(x) }));
      const bookmarks = (d.bookmarks || []).filter(page)
        .map(x => ({ id: x.id, page: x.page, fy: clamp(+x.fy || 0, 0, 1), label: String(x.label || ''), ...time(x) }));
      const saved = updateDoc(d.id, mine => {
        if (!mine.openedAt) { mine.name = String(d.name || mine.name); mine.pages = +d.pages || 0; }
        mine.notes = merge(mine.notes, notes);
        mine.bookmarks = merge(mine.bookmarks, bookmarks);
      });
      if (!saved) return;
      count++;
    }
    refreshItems();
    renderRecent();
    toast(`Imported notes and bookmarks for ${count} book${count === 1 ? '' : 's'}. They appear when you open each one.`);
  } catch (err) { console.warn(err); toast('That file is not a “Where Was I?” export.'); }
}
