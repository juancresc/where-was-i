'use strict';
/* ---------- Tabs ----------
   Only the visible tab has anything on screen: S is its document. Books stay loaded
   while any tab uses them, and tabs on the same book share one copy. */

let tabs = [];        // { id, name, place, at, opener }, in the order shown
let current = null;   // the visible tab
let pending = null;   // the tab that will be visible once its book has loaded
const books = new Map(); // book id -> promise of the loaded book

const tabFor = id => current?.id === id ? current : tabs.find(t => t.id === id);
// Cmd/Ctrl+click and middle-click open a new tab, as in a browser.
const wantsTab = e => e.metaKey || e.ctrlKey || e.button === 1;
// Calls action for clicks and middle-clicks alike.
function onAnyClick(node, action) {
  node.onclick = action;
  node.onauxclick = e => { if (e.button === 1) { e.preventDefault(); action(e); } };
}

function getBook(id, source) {
  let book = books.get(id);
  if (!book) {
    book = loadBook(id, source);
    books.set(id, book);
    book.catch(() => { if (books.get(id) === book) books.delete(id); });
  }
  return book;
}
function releaseBook(id) {
  if (tabs.some(t => t.id === id)) return;
  const book = books.get(id);
  books.delete(id);
  book?.then(freeBook, () => {});
}

// Adds a tab at the end, or after the tab it was opened from and that tab's earlier links.
function addTab(tab, opener = null) {
  let at = tabs.indexOf(opener) + 1 || tabs.length;
  if (opener) while (tabs[at]?.opener === opener) at++;
  tab.opener = opener;
  tabs.splice(at, 0, tab);
  tabsChanged();
  return tab;
}

// Shows a tab, loading its book first if needed. The tab on screen stays until then.
async function showTab(tab, keepHome = false) {
  if (tab === pending) return;
  const token = ++openToken;
  pending = null;
  if (tab === current) { loading(); showHome(false); focusReader(); return; }
  pending = tab;
  loading('Opening…');
  let book;
  try { book = await getBook(tab.id); }
  catch (err) {
    if (!tabs.includes(tab)) return;
    if (token === openToken) { loading(); if (err.code === 'missing') showHome(true); }
    closeTab(tab);
    if (err.code !== 'cancelled') toast(openProblem(err, tab.name));
    return;
  }
  if (token !== openToken) return;
  pending = null;
  hideTab();
  current = tab;
  tab.name = book.name;
  tabsChanged();
  showBook(book, tab.place ?? store.get('pos:' + tab.id, {}), keepHome);
}

// Takes the visible tab off the screen. Its book stays loaded.
function hideTab() {
  if (!S) return;
  setPlacing(false);
  editing = null;
  savePosition();
  glide = zoomGlide = null;
  clearTimeout(epubZoomTimer);
  epubZoomTimer = null;
  epubZoom = 0;
  $('selection-menu').hidden = true;
  for (const n of [...views.keys()]) dropView(n);
  S.view?.destroy();
  $('panel').replaceChildren();
  S = current = null;
}

function closeTab(tab) {
  const at = tabs.indexOf(tab);
  if (at < 0) return;
  if (tab === current) hideTab();
  if (tab === pending) { openToken++; pending = null; loading(); }
  tabs.splice(at, 1);
  releaseBook(tab.id);
  tabsChanged();
  if (current || pending) return;
  if (tabs.length) { showTab(tabs[at] ?? tabs[at - 1], document.body.classList.contains('show-home')); return; }
  document.body.classList.add('no-doc');
  document.title = 'Where Was I?';
  showHome(false);
}
function stepTab(direction) {
  if (tabs.length > 1) showTab(tabs[(tabs.indexOf(pending ?? current) + direction + tabs.length) % tabs.length]);
}

// Follows a link inside the book, here or in a new tab.
async function followLink(dest, e) {
  if (!wantsTab(e)) return goToDestination(dest);
  const doc = S, from = current, front = e.shiftKey;
  const to = await findDestination(doc, dest);
  if (!to) return;
  const tab = addTab({
    id: doc.id, name: doc.name, at: placeName(to.page, doc),
    place: { page: to.page, jump: true, fy: to.fy, zoom: doc.zoom, rotation: doc.rotation },
  }, from);
  if (front) showTab(tab);
}

/* The strip */
function tabsChanged() { saveTabs(); renderTabs(); }
function saveTabs() {
  store.set('tabs', { active: Math.max(0, tabs.indexOf(current ?? pending)), list: tabs.map(({ id, name, place, at }) => ({ id, name, place, at })) });
}
function renderTabs() {
  $('tabs').hidden = tabs.length < 2;
  $('tab-list').replaceChildren(...tabs.map(tab => {
    const go = el('button', { className: 'go', onclick: () => showTab(tab) });
    if (tab === current) go.setAttribute('aria-current', 'true');
    const box = el('div', { className: 'tab' }, go, iconButton('close', 'Close tab', () => closeTab(tab)));
    box.lastChild.dataset.key = tab === current ? 'W' : '';
    box.onmousedown = e => { if (e.button === 1) e.preventDefault(); }; // no autoscroll
    box.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(tab); } };
    return box;
  }));
  labelTabs();
  $('tab-list').querySelector('[aria-current]')?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
// When a book is open more than once, its tabs also say where they are.
function labelTabs() {
  tabs.forEach((tab, i) => {
    const box = $('tab-list').children[i], [go, close] = box.children;
    const twin = tabs.some(t => t !== tab && t.id === tab.id);
    go.replaceChildren(el('span', { className: 'name', textContent: tab.name }), ...(twin && tab.at ? [el('span', { className: 'at', textContent: tab.at })] : []));
    go.title = twin && tab.at ? `${tab.name} · ${tab.at}` : tab.name;
    close.setAttribute('aria-label', `Close ${go.title}`);
  });
}

function restoreTabs() {
  const saved = store.get('tabs');
  if (!Array.isArray(saved?.list)) { // from before there were tabs
    const last = store.get('last');
    if (last && getDoc(last)) openRecent(last);
    return;
  }
  const active = saved.list[saved.active];
  const list = saved.list.filter(t => t && getDoc(t.id));
  if (!list.length) return;
  tabs = list;
  renderTabs();
  showTab(list.includes(active) ? active : list[0]);
}
