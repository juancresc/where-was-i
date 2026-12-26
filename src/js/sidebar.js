'use strict';
/* ---------- Sidebar ---------- */

async function loadOutline(doc) {
  try { doc.outline = await doc.pdf.getOutline() || []; } catch { doc.outline = []; }
  doc.loaded.outline = doc.outline;
  if (doc === S && settings.tab === 'contents') renderPanel();
}
function renderPanel() {
  document.querySelectorAll('[role=tab]').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === settings.tab));
  if (!S) return;
  const panel = $('panel'), doc = getDoc(S.id);
  const empty = text => el('p', { className: 'empty', textContent: text });
  if (settings.tab === 'contents') {
    panel.replaceChildren(!S.outline ? empty('Loading…') : S.outline.length ? outlineList(S.outline, 0) : empty(S.kind === 'epub' ? 'This book has no table of contents.' : 'This PDF has no table of contents.'));
    return;
  }
  if (settings.tab === 'bookmarks') {
    const items = [...doc.bookmarks].sort((a, b) => a.page - b.page || a.fy - b.fy);
    panel.replaceChildren(items.length ? el('ul', {}, ...items.map(b => el('li', { className: 'item' },
      el('button', { className: 'go', onclick: () => goTo(b.page, S.kind === 'epub' || b.fy > 0.02 ? b.fy : null) },
        b.label || placeName(b.page), b.label ? el('span', { className: 'page-no', textContent: placeName(b.page) }) : null),
      iconButton('edit', 'Rename bookmark', () => renameBookmark(b)),
      iconButton('close', 'Remove bookmark', () => removeItem('bookmarks', b.id)),
    ))) : empty('No bookmarks yet. Press B to bookmark your place.'));
    return;
  }
  const marks = doc.highlights.map(h => ({ ...h, marked: true }));
  const notes = [...doc.notes, ...marks].sort((a, b) => a.page - b.page || a.created - b.created);
  panel.replaceChildren(notes.length ? el('ul', {}, ...notes.map(note => el('li', { className: 'item' },
    el('button', { className: 'go', onclick: () => showNote(note) },
      el('span', { className: 'page-no', textContent: placeName(note.page) }),
      note.quote ? quoteOf(note) : null,
      note.text ? el('span', { className: 'body', textContent: note.text }) : null),
    note.marked ? iconButton('close', 'Remove highlight', () => removeItem('highlights', note.id)) : iconButton('edit', 'Edit note', () => editNote(note)),
  ))) : empty('No notes yet. Select some text to highlight it or add a note, or press N and click a spot on the page.'));
}
function quoteOf({ quote, color }) {
  const node = el('span', { className: 'quote', textContent: quote });
  if (color) node.dataset.color = color;
  return node;
}
function outlineList(items, depth) {
  return el('ul', {}, ...items.map(item => {
    const li = el('li');
    const row = el('div', { className: 'item' });
    if (item.items?.length) {
      let child = null;
      const twist = iconButton('next', 'Show or hide subsections', () => toggle());
      twist.classList.add('twist');
      const toggle = () => {
        if (!child) li.append(child = outlineList(item.items, depth + 1)); else child.hidden = !child.hidden;
        twist.setAttribute('aria-expanded', !child.hidden);
      };
      twist.setAttribute('aria-expanded', 'false');
      row.append(twist);
      li.append(row);
      if (depth === 0 && items.length <= 30) toggle();
    } else {
      row.append(el('span', { className: 'twist-space' }));
      li.append(row);
    }
    const go = el('button', { className: 'go', textContent: item.title });
    onAnyClick(go, e => {
      if (item.dest) followLink(item.dest, e);
      else if (item.url) window.open(item.url, '_blank', 'noopener');
    });
    row.append(go);
    return li;
  }));
}
function updateChrome() {
  if (!S) return;
  if (document.activeElement !== $('page-input')) $('page-input').value = S.page;
  $('btn-bookmark').setAttribute('aria-pressed', bookmarksHere().length > 0);
  if (S.kind === 'epub') {
    if (S.anchor) $('page-count').textContent = `${S.count} · ${Math.round(progress() * 100)}%`;
    const paged = settings.layout !== 'scroll';
    $('btn-prev').disabled = S.page <= 1 && (!paged || !!S.view?.atEdge(-1));
    $('btn-next').disabled = S.page >= S.count && (!paged || !!S.view?.atEdge(1));
    return;
  }
  const row = rowIndex(S.page);
  $('btn-prev').disabled = row <= 0;
  $('btn-next').disabled = row >= S.rows.length - 1;
}
