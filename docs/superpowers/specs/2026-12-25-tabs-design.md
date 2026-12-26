# Tabs: design

## Intent

Have several books open at once in one window, and Cmd+click a link inside a book to open that spot in a new tab without losing your place.

## Approaches

- **Browser tabs, one address per book.** Smallest change, and Cmd+W, Ctrl+Tab and reload work natively. Opening several files at once can hit the popup blocker.
- **Tabs inside the app (chosen).** Everything stays in one window, and several files can open at once. A bigger change that uses more memory. Cmd+W still closes the whole app.

## What you see

```
[sidebar] Open  Recent        < 12 / 340 >  - 100% +  ...
[ Dune x ][ Paper.pdf x ][ Paper.pdf · p. 42 x ]  +
------------------------------------------------------
```

- The strip sits under the toolbar and appears once there are two or more tabs. It scrolls sideways when full.
- `+` shows the Recent screen.
- When the same book is open more than once, its tabs also show the page or section.

## Behavior

Opening:

- Open, drop and Recent add a tab and switch to it. If the book is already open, they switch to its tab instead.
- The file picker and drop accept several files. The first one is shown. A file that fails to open is reported and the rest still open.

Links:

- Cmd/Ctrl+click or middle-click on a link within the book, or on a contents entry, opens it in a background tab next to the current one, as browsers do. Adding Shift switches to it.
- Cmd/Ctrl+click on a Recent book opens it in a background tab.
- A plain click still jumps in the same tab. Web links still open in the browser.

Closing and switching:

- The `x` or a middle-click closes a tab, then shows its neighbor. Closing the last one shows Recent.
- Keys: `[` and `]` for previous and next tab, `W` to close. Chrome reserves Cmd+W and Ctrl+Tab, so the app cannot use them.
- Removing a book from Recent closes all its tabs.

Remembering:

- Tabs come back on reload, each at its own place. Only the visible one loads; the others load when first shown.
- Each tab has its own page, scroll position, zoom and rotation. Notes and bookmarks belong to the book, so all its tabs share them.
- A book has one saved place, used when it is opened afresh. The tab you moved in last sets it. A tab opened from a link does not change it until you move in that tab.
- With the app open in two browser windows, the last one to change its tabs sets what comes back.

## How it is built

- New `src/js/tabs.js` holds the ordered tab list and the strip. `S` stays the visible tab's document, so most existing code is unchanged.
- Only the visible tab has anything rendered. Switching away saves its place and removes its pages or EPUB frame. The parsed book stays in memory, so switching back does not re-read the file.
- Tabs on the same book share one parsed copy, freed when the last of them closes. A password-protected PDF asks once per load.
- `open.js` splits into loading a book and showing it. `closeDoc` splits into hiding a tab and freeing a book.
- The tab list is saved in localStorage. With no saved list, startup uses the existing `last` book.

## Added while building

- Recent is now called Library (key `L`), and the toolbar's Open button is gone. The Library has its own, and Cmd/Ctrl+O still works. "Recent" above means the Library.
- Highlighter: turn it on with its button or `H`, and every selection is highlighted at once until it is turned off (button, `H` or Esc). A menu on the button picks one of four colors. Notes keep their own button. Click a highlight to remove it. They are listed with the notes and included in exports.

- The note button or `N`, with nothing selected, places a sticky note where you click next. You write on the note itself, and it saves as you type; drag it to move it, use its × to delete it. An empty one disappears. In an EPUB it stays next to the text it was dropped on, since pages reflow.
- Toolbar buttons have styled tooltips with their shortcuts.
- Changing the layout or the cover option keeps the page being read where it is on the screen. Two pages always fit side by side when chosen.
- On phones, a swipe turns the page in the paged layouts, and an EPUB keeps its line when the screen changes size.

## Not included

Dragging to reorder, reopening a closed tab, side-by-side books, and any limit on the number of tabs.

## Checks

In Chrome, with a PDF and an EPUB: every behavior above, plus switching tabs while a book is loading, reload with several tabs, notes in two tabs of one book, and the one-file build. README features and shortcuts are updated.
