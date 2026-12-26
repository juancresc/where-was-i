'use strict';
/* ---------- Library ---------- */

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
    const go = el('button', { className: 'go' },
        el('span', { className: 'name', textContent: d.name }),
        el('span', { className: 'meta', textContent: `${epub ? `EPUB · ${Math.round(read * 100)}% read` : `PDF · Page ${page} of ${d.pages}`} · ${opened} · ${(d.size / 1048576).toFixed(1)} MB${count(d.notes.length, 'note')}${count(d.highlights.length, 'highlight')}${count(d.bookmarks.length, 'bookmark')}` }),
        el('progress', { max: 1, value: read }));
    onAnyClick(go, e => openRecent(d.id, e));
    return el('li', {}, go,
      iconButton('close', `Remove ${d.name} from the library`, () => removeRecent(d)));
  }));
}
async function removeRecent(d) {
  for (const tab of tabs.filter(t => t.id === d.id)) closeTab(tab);
  if (store.get('last') === d.id) store.remove('last');
  try { await files('readwrite', s => s.delete(d.id)); } catch (err) { console.warn(err); }
  const latest = getDoc(d.id);
  if (latest && latest.notes.length + latest.highlights.length + latest.bookmarks.length) {
    updateDoc(d.id, x => { x.hidden = true; });
    toast('Removed. Its notes, highlights and bookmarks are kept, and come back if you open the file again.');
  } else {
    store.remove('doc:' + d.id);
    store.remove('pos:' + d.id);
    toast('Removed from the library.');
  }
  renderRecent();
}

function exportData() {
  const docs = store.docs().filter(d => d.notes.length + d.highlights.length + d.bookmarks.length)
    .map(({ id, name, pages, notes, highlights, bookmarks }) => ({ id, name, pages, notes, highlights, bookmarks }));
  if (!docs.length) return toast('There are no notes, highlights or bookmarks to export yet.');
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
      const numbers = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
      const highlights = (d.highlights || []).filter(x => page(x) && numbers(x.at, 2) && (Number.isFinite(x.end) || Array.isArray(x.rects) && x.rects.length && x.rects.every(r => numbers(r, 4))))
        .map(x => ({ id: x.id, page: x.page, at: x.at, color: HIGHLIGHT_COLORS.includes(x.color) ? x.color : 'yellow', ...(x.rects ? { rects: x.rects } : { end: x.end }), quote: String(x.quote || ''), ...time(x) }));
      const notes = (d.notes || []).filter(x => page(x) && numbers(x.at, 2))
        .map(x => ({ id: x.id, page: x.page, at: x.at, ...(x.placed === true && { placed: true }), quote: String(x.quote || ''), text: String(x.text || ''), ...time(x) }));
      const bookmarks = (d.bookmarks || []).filter(page)
        .map(x => ({ id: x.id, page: x.page, fy: clamp(+x.fy || 0, 0, 1), label: String(x.label || ''), ...time(x) }));
      const saved = updateDoc(d.id, mine => {
        if (!mine.openedAt) { mine.name = String(d.name || mine.name); mine.pages = +d.pages || 0; }
        mine.notes = merge(mine.notes, notes);
        mine.highlights = merge(mine.highlights, highlights);
        mine.bookmarks = merge(mine.bookmarks, bookmarks);
      });
      if (!saved) return;
      count++;
    }
    refreshItems();
    renderRecent();
    toast(`Imported notes, highlights and bookmarks for ${count} book${count === 1 ? '' : 's'}. They appear when you open each one.`);
  } catch (err) { console.warn(err); toast('That file is not a “Where Was I?” export.'); }
}
