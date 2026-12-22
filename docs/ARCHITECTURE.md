# Architecture

Nifa Capture is a Manifest V3 extension made of plain ES modules. The service worker coordinates captures, scripts are injected into a page only when needed, and each larger feature has its own extension page.

```mermaid
flowchart LR
  Entry[Popup, shortcut or context menu] --> SW[background.js]
  SW <--> CS[content/capture.js]
  SW --> DB[(IndexedDB)]
  DB --> Editor[Editor]
  DB --> Library[Library]
  Entry --> Rec[Recorder page]
  Rec <--> Overlay[content/rec-overlay.js]
  Rec --> DB
```

## Taking a screenshot

1. `startCapture()` in `src/background.js` receives the mode and injects `src/content/capture.js` if the page does not have it yet.
2. For area and element modes, the content script returns a rectangle in document coordinates (`nc:region-chosen`).
3. One of two engines produces the image:
   - **Standard:** `nc:prepare` returns a grid of scroll positions. The worker scrolls to each one, calls `captureVisibleTab` and draws the visible slice on an `OffscreenCanvas`. Calls are spaced out to respect Chrome's rate limit.
   - **Pixel-perfect:** the worker attaches `chrome.debugger` and calls `Page.captureScreenshot` beyond the viewport. If this fails, it falls back to Standard.
4. `nc:restore` puts the page back as it was, even after an error.
5. `deliver()` saves the capture to IndexedDB, then opens the editor or downloads the file.

An area that is already fully visible is captured without scrolling, so open menus stay open.

## Freezing hover states

`freeze()` marks the hovered elements with `data-nifa-hover`, copies every `:hover` rule to that attribute, pins the computed styles of open popups and blocks the pointer events that would close them. Stylesheets the page cannot read because of cross-origin rules are fetched by the service worker without cookies. `unfreeze()` reverses all of it.

## Editor

`src/editor/editor.js` keeps the original image and a list of annotation objects. The same `drawScene()` function renders the view and the export. Annotations are not stored: only the library thumbnail is updated after an export.

`src/lib/pdf.js` writes PDFs without a library, using lossless or JPEG image strips.

## Recorder

The recorder page owns the streams, so recording continues while you move between tabs. Microphone and system audio are mixed with the Web Audio API and passed to `MediaRecorder`. `src/lib/webm-fix.js` then adds the duration that Chrome leaves out of WebM files, which makes them seekable.

## Storage

| Store | Content |
| --- | --- |
| IndexedDB `nifa-capture` | Captures, their metadata and thumbnails |
| IndexedDB, records with `temp` | Working copies made while the library is off. `cleanTemp()` in the service worker removes them after their editor tab closes. |
| `chrome.storage.sync` | Settings. Defaults are in `src/lib/settings.js`. |
| `chrome.storage.local` | Last export format |
| `chrome.storage.session` | Current recording state |

## Messages

| Prefix | Between |
| --- | --- |
| `capture`, `freeze`, `record` | Popup → service worker |
| `nc:*` | Service worker or extension pages ↔ capture script |
| `rec:*` | Recorder page ↔ recording overlay, popup and service worker |
