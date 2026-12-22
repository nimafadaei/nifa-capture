<div align="center">

<img src="icons/icon128.png" width="96" alt="Nifa Capture icon">

# Nifa Capture

**Screenshots, annotations and screen recording in one private Chrome extension.**

[![CI](https://github.com/nimafadaei/nifa-capture/actions/workflows/ci.yml/badge.svg)](https://github.com/nimafadaei/nifa-capture/actions/workflows/ci.yml)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-7c3aed)
![Chrome 116+](https://img.shields.io/badge/Chrome-116%2B-2563eb?logo=googlechrome&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-10b981)
[![MIT license](https://img.shields.io/badge/license-MIT-111827)](LICENSE)

English · [فارسی](README.fa.md)

</div>

![A captured page in the editor, with a highlight, a numbered box, an arrow and a text note](docs/images/editor.png)

Capture an area, an element, a full page or another window, mark it up, and export it as PNG, JPG, WebP or PDF. You can also record a tab, a window or the whole screen and draw on the page while you record. Captures stay in your browser: there is no account, no analytics and no upload.

## Install

Nifa Capture is not on the Chrome Web Store, so you load it by hand:

1. Download `nifa-capture-<version>.zip` from [Releases](https://github.com/nimafadaei/nifa-capture/releases) and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Pin Nifa Capture from the puzzle-piece menu.

You can also clone this repository and load its root folder. There is no build step.

To update, replace the files in the same folder and click the reload icon on `chrome://extensions`. Removing the extension also deletes its library, so export anything you want to keep first.

## Features

### Screenshots

| Mode | What it captures |
| --- | --- |
| **Select area** | Any region. Drag near the edge to auto-scroll, resize with handles, nudge with the arrow keys. |
| **Full page** | The whole page, top to bottom, with sticky headers shown once and lazy images loaded first. |
| **Visible part** | What is on screen now. |
| **Pick element** | One element. Use <kbd>↑</kbd> and <kbd>↓</kbd> to move to its parent or back. |
| **Delayed** | The visible part after 3, 5 or 10 seconds. |
| **Screen / window** | Any window or display, including the browser's address bar. |

**Freeze hover menus.** Dropdowns and hover states normally close when you reach for a screenshot tool. Hover the menu, press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd>, and it stays open while you capture.

**Two capture engines.** *Standard* scrolls and stitches. *Pixel-perfect* renders the page in one shot through the Chrome DevTools Protocol, with 1×, 2× or 3× output and preset page widths from 390 to 1920 px. If it fails on a page, the extension falls back to Standard.

### Editor

- **Draw:** arrow, rectangle, ellipse, line, pen, highlighter, highlight box, text and numbered steps
- **Hide or focus:** blur, pixelate, solid redaction, spotlight and magnifier
- **Inspect:** pixel ruler and color picker that copies the HEX value
- **Finish:** crop, rotate, flip, resize, gradient backgrounds and a browser-window frame
- **Export:** PNG, JPG, WebP, or PDF as one long page, A4 or Letter. You can also copy or print.

Annotations stay editable while the editor tab is open. The library keeps the original capture, so export your marked-up version before you close the tab.

For passwords and other secrets, use **Redact**. Blur and pixelate are for appearance and can sometimes be reversed.

### Screen recorder

<img src="docs/images/recorder.png" width="760" alt="Recorder setup with source, audio, quality and extras">

- Records a tab, a window or the entire screen
- Mixes the microphone with tab or system audio, and lets you mute each one while recording
- Presets from 720p at 24 fps to 4K at 60 fps, plus custom resolution, frame rate and bitrate
- WebM (VP9, AV1, VP8) or MP4 (H.264), depending on what your browser supports
- On-page toolbar with pen, highlighter, shapes and spotlight, plus click ripples, a cursor halo and a webcam bubble

### Library and settings

| Popup | Library |
| :---: | :---: |
| <img src="docs/images/popup.png" width="260" alt="Extension popup"> | <img src="docs/images/library.png" width="560" alt="Library of captures"> |

The library keeps your newest 60 screenshots and removes older ones. You can raise the limit to 300 in **Settings → General** with Advanced mode on. Recordings stay until you delete them.

You can also turn the library off there. New screenshots are then removed after you close their editor tab, and recordings are only kept if you download them.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Select an area |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | Capture the full page |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | Freeze or release hover menus |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> | Open the recorder, or stop recording |

Change them, or add shortcuts for the visible part and element modes, at `chrome://extensions/shortcuts`.

<details>
<summary><b>Editor shortcuts</b></summary>

| Key | Tool | Key | Tool |
| --- | --- | --- | --- |
| <kbd>V</kbd> | Select | <kbd>N</kbd> | Numbered step |
| <kbd>H</kbd> | Pan | <kbd>B</kbd> | Blur |
| <kbd>C</kbd> | Crop | <kbd>X</kbd> | Pixelate |
| <kbd>A</kbd> | Arrow | <kbd>D</kbd> | Redact |
| <kbd>R</kbd> | Rectangle | <kbd>F</kbd> | Spotlight |
| <kbd>O</kbd> | Ellipse | <kbd>G</kbd> | Magnifier |
| <kbd>L</kbd> | Line | <kbd>K</kbd> | Measure |
| <kbd>P</kbd> | Pen | <kbd>I</kbd> | Color picker |
| <kbd>M</kbd> | Highlighter | <kbd>Ctrl</kbd>+<kbd>S</kbd> | Save |
| <kbd>Y</kbd> | Highlight box | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> | Copy image |
| <kbd>T</kbd> | Text | <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo |

</details>

## Privacy and permissions

Nifa Capture asks for broad permissions because it has to work on any page you choose to capture. [PRIVACY.md](PRIVACY.md) covers what is stored and the one kind of network request the extension makes.

| Permission | Why it is needed |
| --- | --- |
| `activeTab`, `tabs`, `scripting`, `<all_urls>` | Find the current tab and add the selection, scrolling and recording tools to it |
| `debugger` | Run the optional Pixel-perfect engine. Chrome shows a debugging bar while it is in use. |
| `tabCapture`, `desktopCapture` | Record a tab and its audio, and capture a window or screen |
| `storage`, `unlimitedStorage` | Save settings and the local library |
| `downloads` | Save exported files |
| `contextMenus`, `notifications` | Add right-click actions and report failed captures |

## Limits

- Chrome does not let extensions run on `chrome://` pages or the Chrome Web Store. Only visible part and screen capture work there.
- Very large captures are scaled down to fit canvas limits, with a note in the editor.
- When you record a window, its own audio is not available. The current tab's audio is recorded instead.
- Tab recording has to start from the page itself, with the toolbar icon or the shortcut.

## Development

The extension is plain JavaScript, HTML and CSS with no runtime or build dependencies. Node.js 22 or later is only needed for the helper scripts:

```bash
git clone https://github.com/nimafadaei/nifa-capture.git
cd nifa-capture
npm run check   # validate the manifest, file references and JavaScript syntax
npm run icons   # regenerate the PNG icons
```

```text
nifa-capture/
├── manifest.json
├── icons/
├── src/
│   ├── background.js     service worker: capture, stitching, routing
│   ├── content/          scripts injected into pages on demand
│   ├── editor/           annotation editor and export
│   ├── recorder/         recording setup, controls and result
│   ├── library/          saved captures
│   ├── options/          settings
│   ├── popup/            toolbar popup
│   ├── camera/           webcam bubble
│   ├── lib/              settings, IndexedDB, PDF writer, WebM fix
│   └── shared/           icons and UI styles
├── tools/                icon generator and validator
└── docs/
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts work together.

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Author

Made by **Nima Fadaei** · [Website](https://nimaafadaei.ir/) · [LinkedIn](https://www.linkedin.com/in/nimafadaei/) · [Telegram](https://t.me/nimaafadaei)

## License

[MIT](LICENSE) © 2026 Nima Fadaei
