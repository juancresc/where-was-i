# Where Was I?

A PDF and EPUB reader that remembers your place. It is a plain web page: no server, no install, no account, and it works offline.

![Reading an EPUB in the soft dark view, with a note in the sidebar and a bookmark](docs/screenshot.png)

## Run it

[Download the ZIP](../../archive/refs/heads/main.zip) or clone the repository, then double-click `index.html`. Keep the `src` folder next to it. Tested in Chrome only.

On a Mac, if the page can't load its files, allow your browser under System Settings → Privacy & Security → Files and Folders, or move the app out of Documents, Desktop and Downloads.

## Features

- Reopens your books where you left off
- Tabs: Cmd/Ctrl + click a link inside a book to open it in a new one
- A highlighter in four colors: turn it on and select text. Click a highlight to remove it
- Works on phones: swipe to turn the page in the paged layouts
- Notes on selected text, sticky notes you can drag around the page, bookmarks and table of contents
- Five color themes, zoom, and continuous, one-page or two-page layouts

There is no text search, and copy-protected (DRM) EPUBs can't be opened.

## Shortcuts

| Key | Action |
| --- | --- |
| `Space`, `Shift` + `Space` | Continue reading, scroll back |
| `←` `→` | Previous / next page or section |
| `Home` `End` | First / last page or section |
| `[` `]` | Previous / next tab |
| `W` | Close the tab |
| `+` `-`, `Cmd/Ctrl` + `0` | Zoom, reset zoom |
| `H` `N` `B` | Highlighter, add a note, bookmark |
| `S` `L` `F` | Sidebar, library, fullscreen |
| `Cmd/Ctrl` + `O` | Open files |

## Your data

Everything stays in your browser and nothing is uploaded. Clearing browser data erases it, so back up with **Export notes and highlights** in the Library (the books themselves are not included).

## Development

There is no build step: edit the files and reload. `node build.mjs` optionally packs everything into one file, `dist/where-was-i.html`.

PDFs are rendered by Mozilla's [PDF.js](https://mozilla.github.io/pdf.js/) (Apache-2.0). See [`src/vendor/LICENSES.txt`](src/vendor/LICENSES.txt).
