'use strict';
/* Shows one EPUB section at a time in a locked-down iframe. */
// Sticky notes look the same on a PDF page and inside a book's frame, where the page's own styles don't reach.
Epub.STICKY = sticky => `
  ${sticky}, ${sticky} * { all: initial; box-sizing: border-box; color: #2b2410; font: 13px/1.45 system-ui, sans-serif; }
  ${sticky} { position: absolute; z-index: 9; display: block; width: 190px; padding: 16px 12px 10px; background: #ffe98a; border-radius: 3px; box-shadow: 0 3px 10px rgb(0 0 0 / .3); cursor: grab; touch-action: none; user-select: none; }
  ${sticky}:active { cursor: grabbing; }
  ${sticky}:focus-within { z-index: 10; box-shadow: 0 6px 20px rgb(0 0 0 / .4); }
  ${sticky} textarea { display: block; width: 100%; min-height: 38px; max-height: 320px; overflow: auto; field-sizing: content; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none; }
  ${sticky} textarea:focus { pointer-events: auto; cursor: text; user-select: text; }
  ${sticky} textarea::placeholder { color: rgb(43 36 16 / .55); }
  ${sticky} button { position: absolute; top: 0; right: 0; width: 22px; height: 20px; font-size: 15px; line-height: 20px; text-align: center; cursor: pointer; opacity: 0; }
  ${sticky}:hover button, ${sticky}:focus-within button { opacity: .7; }
  ${sticky} button:hover, ${sticky} button:focus-visible { opacity: 1; }`;

Epub.createView = (() => {

const { prepareSection, resolve, isExternal, XLINK } = Epub;

const COLORS = {
  light: { page: '#ffffff', text: '#1d1f21' },
  sepia: { page: '#f6ecd6', text: '#3c3022', link: '#7c4a1c', force: true },
  dim: { page: '#ffffff', text: '#1d1f21' },
  code: { page: '#1e1e1e', text: '#d4d4d4', link: '#4daafc', force: true, dark: true },
  dark: { page: '#141414', text: '#e0e0e0', link: '#6cc5ab', force: true, dark: true },
};
// No scripts, no network: only this book's own images, fonts and styles.
const POLICY = "default-src 'none'; img-src blob: data:; media-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'";
const INKS = { yellow: '255 205 0', green: '70 200 90', blue: '60 150 255', pink: '255 90 160' };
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
      html { font-size: ${18 * style.zoom}px !important; background: ${c.page} !important; color-scheme: ${c.dark ? 'dark' : 'light'}; margin: 0 !important; padding: 0 !important; ${paged() ? 'overflow: hidden !important; height: 100% !important; touch-action: pinch-zoom;' : 'overflow-x: hidden; overflow-y: auto;'} }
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
      ${Object.entries(INKS).map(([name, ink]) => `::highlight(reader-${name}) { background-color: rgb(${ink} / .4); }`).join('\n')}
      html[data-placing] * { cursor: crosshair !important; }
      ::selection { background: rgb(40 120 230 / .35); }
      button[data-reader] { all: initial; cursor: pointer; box-sizing: border-box; font: 14px system-ui, sans-serif; }
      button[data-reader]:focus-visible { outline: 2px solid ${c.link || '#1f5fbf'}; }
      button[data-reader=next] { display: ${paged() ? 'none' : 'block'}; margin: 56px auto 0; padding: 9px 16px; border-radius: 6px; color: ${c.text}; border: 1px solid color-mix(in srgb, ${c.text} 35%, transparent); }
${Epub.STICKY('[data-reader=sticky]')}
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
  let laidW = 0, laidH = 0; // the size the text was last laid out for
  const outdated = () => W() !== laidW || paged() && H() !== laidH;
  function layout(place) {
    laidW = W(); laidH = H();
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
  let lastPlace = 0;
  function moved() { lastPlace = position(); hooks.onMove(section, lastPlace); }
  function resized() {
    // By now a new width has moved the text to other lines, so go by the place noted before that.
    if (outdated()) { layout(lastPlace); moved(); return; }
    // Only the height changed, as when a phone hides its address bar. The text stays put unless a picture above it is resized.
    laidH = H();
    const place = position(), before = rectAt(place)?.top;
    styleNode.textContent = css();
    const shift = (rectAt(place)?.top ?? 0) - (before ?? 0);
    if (Math.abs(shift) > 1) { scroller().scrollTop += shift; drawPins(); }
  }

  /* Notes */
  let notes = [];
  const columnWidth = box => paged() ? W() / (style.layout === 'spread' && W() >= 700 ? 2 : 1) : box.width;
  // A point on the screen as how far across the column it is and the nearest place in the text.
  function spotAt(x, y) {
    x = Math.min(Math.max(x, 0), W() - 1);
    y = Math.min(Math.max(y, 0), H() - 1);
    const box = body.getBoundingClientRect(), column = columnWidth(box);
    const left = paged() ? Math.floor(x / column) * column : box.left;
    const inText = Math.min(Math.max(x, left + 30), left + column - 30);
    const spot = doc.caretPositionFromPoint?.(inText, y), range = spot ? null : doc.caretRangeFromPoint?.(inText, y);
    const node = spot?.offsetNode ?? range?.startContainer, entry = nodes.find(n => n.node === node);
    const place = entry && total ? (entry.start + (spot ? spot.offset : range.startOffset)) / total
      // Not on text: the next line below or, past the end of a column, the start of the next one.
      : total ? Math.min(firstOffset(r => paged() && r.left >= left + column || r.right > left && r.bottom > y), total - 1) / total : 0;
    return [(x - left) / column, place];
  }
  function drawPins() {
    if (!doc) return;
    body.querySelectorAll('[data-reader=pin], [data-reader=sticky]').forEach(p => p.remove());
    const box = body.getBoundingClientRect();
    for (const note of notes) {
      const r = rectAt(note.at[1]) || { left: 0, top: box.top + 40 };
      const column = columnWidth(box), left = paged() ? Math.floor((r.left - box.left) / column) * column : 0;
      if (note.placed) {
        const sticky = hooks.makeSticky(note, doc, (x, y) => hooks.onMoveNote(note, section, spotAt(x, y)));
        sticky.dataset.reader = 'sticky';
        // Keeps it inside the column or, when scrolling, inside the window.
        const [min, max] = paged() ? [left, left + column] : [-box.left, W() - box.left];
        sticky.style.left = Math.max(min, Math.min(left + note.at[0] * column, max - 190)) + 'px';
        sticky.style.top = r.top - box.top + 'px';
        body.append(sticky);
        continue;
      }
      const pin = doc.createElement('button');
      pin.dataset.reader = 'pin';
      pin.textContent = '✎';
      pin.title = note.text || note.quote;
      pin.setAttribute('aria-label', 'Open note');
      pin.style.left = left + 1 + 'px';
      pin.style.top = r.top - box.top + 'px';
      pin.onclick = () => hooks.onNote(note);
      body.append(pin);
    }
    hooks.resumeSticky(body);
  }

  /* Highlights, painted by the browser over ranges of text, so the book's own markup stays as it is. */
  let highlights = []; // { id, color, range }
  function drawHighlights(list) {
    const { CSS, Highlight } = frame.contentWindow;
    const point = offset => {
      const n = nodes.findLast(n => n.start <= offset) || nodes[0];
      return [n.node, Math.min(offset - n.start, n.node.length)];
    };
    highlights = !nodes.length ? [] : list.map(h => {
      const range = doc.createRange();
      range.setStart(...point(Math.round(h.at[1] * total)));
      range.setEnd(...point(Math.round(h.end * total)));
      return { id: h.id, color: h.color, range };
    });
    if (!Highlight || !CSS.highlights) return;
    for (const name of Object.keys(INKS)) CSS.highlights.set('reader-' + name, new Highlight(...highlights.filter(h => h.color === name).map(h => h.range)));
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
    drawHighlights(hooks.highlightsFor(n));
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
        if (!doc || outdated()) return; // resized() is about to run
        if (paged()) { scroller().scrollLeft = scroller().scrollTop = 0; return; }
        if (Math.abs(scroller().scrollTop - lastScroll) > 2) held = null;
        lastScroll = scroller().scrollTop;
        hooks.onScroll();
        moved();
      });
    });
    const follow = e => {
      const a = e.target.closest?.('a');
      const href = a && (a.getAttribute('href') || a.getAttributeNS(XLINK, 'href'));
      if (!href) return;
      e.preventDefault();
      if (/^(https?|mailto):/i.test(href)) window.open(href, '_blank', 'noopener');
      else if (!isExternal(href)) hooks.onLink(resolve(href, book.sections[section - 1]), e);
    };
    doc.addEventListener('click', hooks.onPlace, true);
    doc.addEventListener('click', follow);
    doc.documentElement.toggleAttribute('data-placing', placing);
    doc.addEventListener('auxclick', e => { if (e.button === 1) follow(e); });
    doc.addEventListener('keydown', hooks.onKey);
    doc.addEventListener('wheel', hooks.onWheel, { passive: false });
    doc.addEventListener('pointerup', hooks.onPointerUp);
    hooks.wireDrop(doc);
    hooks.wireSwipe(doc);
  }
  function focus() { frame?.contentWindow.focus(); }

  let resizeTimer;
  const observer = new ResizeObserver(() => {
    if (!doc || !host.clientWidth) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (doc && host.clientWidth && (outdated() || H() !== laidH)) resized(); }, 60);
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
    setNotes(list, marked) { if (!doc) return; notes = list; drawPins(); drawHighlights(marked); },
    setPlacing(on) { doc?.documentElement.toggleAttribute('data-placing', on); },
    spotAt,
    highlightAt({ clientX: x, clientY: y }) {
      const found = doc && highlights.findLast(h => [...h.range.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom));
      if (!found) return null;
      const box = frame.getBoundingClientRect();
      return { id: found.id, right: x + box.left, bottom: y + box.top };
    },
    selection() {
      const s = doc?.getSelection();
      if (!s?.rangeCount || s.isCollapsed) return null;
      const range = s.getRangeAt(0), text = s.toString().replace(/\s+/g, ' ').trim();
      const rects = [...range.getClientRects()].filter(r => r.width && r.height);
      if (!text || !rects.length) return null;
      const entry = nodes.find(n => n.node === range.startContainer) || nodes.find(n => range.comparePoint(n.node, 0) >= 0);
      const offset = entry ? entry.start + (entry.node === range.startContainer ? range.startOffset : 0) : 0;
      const endNode = nodes.find(n => n.node === range.endContainer) || nodes.findLast(n => range.comparePoint(n.node, n.node.length) <= 0);
      const end = endNode ? endNode.start + (endNode.node === range.endContainer ? range.endOffset : endNode.node.length) : offset;
      const box = frame.getBoundingClientRect(), last = rects.at(-1);
      return { page: section, text, fraction: total ? offset / total : 0, end: total ? end / total : 0, last: { right: last.right + box.left, bottom: last.bottom + box.top } };
    },
    clearSelection() { doc?.getSelection()?.removeAllRanges(); },
    destroy() { token++; observer.disconnect(); clearTimeout(resizeTimer); frame?.remove(); frame = doc = null; host.replaceChildren(); },
  };
}

return createView;
})();
