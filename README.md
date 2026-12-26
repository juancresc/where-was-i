# Where Was I?

A PDF and EPUB reader that remembers your place. It is a plain web page you open from a folder: no server, no install, no account, and it works offline.

![Reading an EPUB in the soft dark view, with a note in the sidebar and a bookmark](docs/screenshot.png)

## Use it

1. On GitHub, choose **Code → Download ZIP** and unzip it (or clone the repository).
2. Double-click `index.html`. Keep the `src` folder next to it.
3. Open a PDF or EPUB, or drop one on the window.

Next time, your last book reopens where you left off. Tested in Chrome; other browsers are untested.

## Features

- **Your place is saved** as you read: page, scroll position and zoom.
- **Continue reading** scrolls smoothly to the next part, keeping the last few lines in view, and moves on to the next page or section when you reach the end. **Scroll back** does the same in reverse.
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
| `Shift` + `Space` | Scroll back |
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

There is no build step: edit the files and reload `index.html`.

- `index.html`: the page, and the list of scripts in load order.
- `src/style.css`: all styles.
- `src/js/`: the app, one file per area, such as `open.js`, `navigation.js`, `notes.js` and `epub-view.js`. They are plain scripts that share one scope, because browsers block ES modules on `file://` pages.
- `src/vendor/`: PDF.js and its fonts and character maps, loaded only when a PDF needs them.

### One-file version

On a Mac, the browser may not be allowed to read the `src` folder when the app is in Documents, Desktop or Downloads. Allow it in System Settings → Privacy & Security → Files and Folders, move the app elsewhere, or pack everything into a single file (needs Node.js, no packages):

```sh
node build.mjs
```

This writes `dist/where-was-i.html`, about 5 MB, which works on its own.

## Credits

PDFs are rendered by Mozilla's [PDF.js](https://mozilla.github.io/pdf.js/) (Apache-2.0). Licenses for the bundled components are in [`src/vendor/LICENSES.txt`](src/vendor/LICENSES.txt).
