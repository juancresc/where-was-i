# Where Was I?

A PDF and EPUB reader that remembers your place. It is one HTML file: no server, no install, no account, and it works offline.

![Reading an EPUB in the soft dark view, with a note in the sidebar and a bookmark](docs/screenshot.png)

## Use it

1. Download [`index.html`](index.html) (on its GitHub page, use **Download raw file**).
2. Double-click it to open it in your browser.
3. Open a PDF or EPUB, or drop one on the window.

Next time, your last book reopens where you left off. Tested in Chrome; other browsers are untested.

## Features

- **Your place is saved** as you read: page, scroll position and zoom.
- **Continue reading** scrolls smoothly to the next part, keeping the last few lines in view, and moves on to the next page or section when you reach the end.
- **Recent books**, with your progress in each.
- **Notes**, on selected text or on a page, and **bookmarks** you can name.
- **Zoom** with buttons, presets, trackpad pinch or Cmd/Ctrl + scroll. In an EPUB it changes the text size.
- **Colors:** light, sepia, dim, soft dark (like VS Code) and dark.
- **Layouts:** continuous, one page or two pages, plus rotation (PDF) and fullscreen.
- **Table of contents**, working links and password-protected PDFs.

## Shortcuts

| Key | Action |
| --- | --- |
| `←` `→` | Previous / next page (or EPUB section when scrolling) |
| `Space` | Continue reading |
| `Home` `End` | First / last page or section |
| `+` `-` | Zoom |
| `Cmd/Ctrl` + `0` | Fit width (PDF) or normal text size (EPUB) |
| `B` | Add or remove a bookmark |
| `N` | Add a note |
| `S` | Show or hide the sidebar |
| `R` | Recent books |
| `F` | Fullscreen |
| `Cmd/Ctrl` + `O` | Open a file |

## Your data

Books, notes, bookmarks and reading positions are stored only in your browser, and nothing is uploaded. The original files are never changed.

Clearing your browser data erases all of it. Use **Export notes and bookmarks** on the Recent screen to make a backup; it does not include the books themselves.

Notes are matched to a book by its contents, so renaming or moving the file keeps them.

## Limits

- No text search yet.
- Copy-protected (DRM) EPUBs, such as most store-bought ones, can't be opened.
- Scripts inside EPUBs are blocked, so interactive books won't be interactive.

## Development

The source is in `src/`. The `index.html` at the top level is generated, so don't edit it directly. After a change, rebuild it with Node.js (no packages needed):

```sh
node build.mjs
```

Everything goes into one file because macOS may let the browser read only the file you double-click, not the ones next to it.

## Credits

PDFs are rendered by Mozilla's [PDF.js](https://mozilla.github.io/pdf.js/) (Apache-2.0). Licenses for the bundled components are in [`src/vendor/LICENSES.txt`](src/vendor/LICENSES.txt).
