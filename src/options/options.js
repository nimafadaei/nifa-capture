import { DEFAULTS, getSettings, setSettings, resetSettings, applyTheme, buildFilename, formatBytes, QUALITY_PRESETS } from '../lib/settings.js';
import { listCaptures, clearCaptures } from '../lib/db.js';
import { icon, hydrateIcons, initTooltips } from '../shared/icons.js';

const $ = (s) => document.querySelector(s);
let settings;

const SECTIONS = [
  { id: 'general', icon: 'settings', title: 'General', desc: 'Look & feel, what happens after a capture, and file naming.' },
  { id: 'screenshot', icon: 'camera', title: 'Screenshots', desc: 'How full-page, area and element captures are taken.' },
  { id: 'editor', icon: 'edit', title: 'Editor', desc: 'Defaults for annotation tools and export.' },
  { id: 'recording', icon: 'video', title: 'Recording', desc: 'Sources, audio, quality and on-screen effects.' },
  { id: 'shortcuts', icon: 'keyboard', title: 'Shortcuts', desc: 'Keyboard shortcuts for every action.' },
  { id: 'storage', icon: 'library', title: 'Library & data', desc: 'Your local capture history, backup and reset.' },
  { id: 'about', icon: 'info', title: 'About', desc: 'What Nifa Capture can do.' }
];

const seg = (opts) => ({ type: 'seg', opts });
const SCHEMA = {
  general: [
    { group: 'Appearance' },
    { key: 'theme', label: 'Theme', desc: 'Applies to the popup, editor, recorder and this page.', ...seg([['auto', 'System'], ['light', 'Light'], ['dark', 'Dark']]) },
    { group: 'After capturing' },
    { key: 'afterCapture', label: 'After a screenshot', desc: 'Open the annotation editor first, or save the image straight away.', ...seg([['editor', 'Open editor'], ['download', 'Save directly']]) },
    { key: 'autoCopy', label: 'Copy to clipboard automatically', desc: 'When the editor opens, the screenshot is already on your clipboard — paste it anywhere.', type: 'toggle' },
    { key: 'askWhereToSave', label: 'Ask where to save each file', desc: 'Show the “Save as” dialog instead of saving to your Downloads folder.', type: 'toggle' },
    { key: 'filenameTemplate', label: 'File name pattern', desc: 'Build names from tokens. Click a token to insert it.', type: 'filename', adv: true },
    { group: 'History' },
    { key: 'keepHistory', label: 'Keep a library of recent captures', desc: 'Stored only on this computer — nothing is uploaded. When off, new captures are not kept after you close their tab.', type: 'toggle' },
    { key: 'historyLimit', label: 'Library size', desc: 'Older screenshots are removed automatically. Recordings stay until you delete them.', type: 'range', min: 10, max: 300, step: 10, unit: ' screenshots', adv: true }
  ],
  screenshot: [
    { group: 'Full page' },
    { key: 'captureEngine', label: 'Capture engine', desc: '<b>Standard</b> scrolls and stitches the page (works everywhere). <b>Pixel-perfect</b> renders the whole page in one shot through Chrome DevTools — sharper seams, supports 2×/3× retina and device widths; Chrome shows a short “debugging” bar while it runs.', ...seg([['stitch', 'Standard'], ['devtools', 'Pixel-perfect']]) },
    { key: 'scaleFactor', label: 'Output scale', desc: 'Pixel-perfect engine only. Export retina-quality images on any monitor.', type: 'select', opts: [[0, 'Native (screen)'], [1, '1× (standard)'], [2, '2× (retina)'], [3, '3× (ultra)']], adv: true, tag: 'Pixel-perfect' },
    { key: 'emulateWidth', label: 'Page width', desc: 'Pixel-perfect engine only. Capture the page as it looks on another screen size.', type: 'select', opts: [[0, 'Current window'], [1920, '1920 · Desktop HD'], [1440, '1440 · Laptop'], [1280, '1280 · Small laptop'], [1024, '1024 · Tablet landscape'], [768, '768 · Tablet'], [390, '390 · Phone']], adv: true, tag: 'Pixel-perfect' },
    { key: 'hideFixed', label: 'Hide sticky headers while scrolling', desc: 'Fixed and sticky bars appear only once instead of repeating down the page.', type: 'toggle' },
    { key: 'hideScrollbars', label: 'Hide scrollbars', desc: 'No scrollbar strip at the edge of your screenshots.', type: 'toggle' },
    { key: 'preloadLazy', label: 'Load lazy images first', desc: 'Quickly scrolls through the page so lazy-loaded images and animations are ready before capturing.', type: 'toggle' },
    { key: 'captureInnerScroll', label: 'Detect scrolling containers', desc: 'For apps whose content scrolls inside a panel (dashboards, web apps) instead of the page.', type: 'toggle', adv: true },
    { key: 'pauseAnimations', label: 'Pause animations & transitions', desc: 'Prevents half-faded elements in long captures.', type: 'toggle', adv: true },
    { key: 'scrollDelay', label: 'Wait after each scroll', desc: 'Increase for slow pages or heavy animations.', type: 'range', min: 100, max: 2000, step: 50, unit: ' ms', adv: true },
    { key: 'maxPageHeight', label: 'Maximum page height', desc: 'Safety limit for infinite-scroll pages.', type: 'range', min: 5000, max: 80000, step: 1000, unit: ' px', adv: true },
    { group: 'Other modes' },
    { key: 'delaySeconds', label: 'Default delay', desc: 'For delayed captures — time to open menus or tooltips.', type: 'select', opts: [[3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds']] },
    { group: 'Saving' },
    { key: 'imageFormat', label: 'Default image format', desc: 'PNG is lossless — best for interfaces and text.', ...seg([['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WebP']]) },
    { key: 'jpgQuality', label: 'JPG / WebP quality', desc: 'Higher means sharper but larger files.', type: 'range', min: 50, max: 100, step: 1, unit: '%', adv: true }
  ],
  editor: [
    { group: 'Annotation defaults' },
    { key: 'defaultColor', label: 'Default color', desc: 'Starting color for shapes, arrows and text.', type: 'color' },
    { key: 'defaultStroke', label: 'Default line width', desc: 'For arrows, boxes, lines and pen.', type: 'range', min: 1, max: 20, step: 1, unit: ' px' },
    { key: 'defaultFont', label: 'Default text size', desc: '', type: 'range', min: 10, max: 72, step: 1, unit: ' px' },
    { key: 'beautifyDefault', label: 'Add background frame automatically', desc: 'Puts every screenshot on a soft gradient with rounded corners & shadow — perfect for sharing.', type: 'toggle' },
    { group: 'PDF export' },
    { key: 'pdfQuality', label: 'PDF image quality', desc: '<b>Lossless</b> keeps every pixel. <b>High</b> uses JPEG for much smaller PDFs.', ...seg([['lossless', 'Lossless'], ['high', 'High (smaller)']]) }
  ],
  recording: [
    { group: 'Source & audio' },
    { key: 'recSource', label: 'Default source', desc: '<b>Tab</b> records page content only. <b>Window</b> includes Chrome’s address bar and tabs. <b>Screen</b> records everything.', ...seg([['tab', 'Tab'], ['window', 'Chrome window'], ['screen', 'Entire screen']]) },
    { key: 'recMic', label: 'Microphone', desc: 'Record your voice.', type: 'toggle' },
    { key: 'recSystemAudio', label: 'System / tab audio', desc: 'Record sound from the tab or your computer.', type: 'toggle' },
    { key: 'recNoiseSuppression', label: 'Noise suppression', desc: 'Removes background noise and echo from the microphone.', type: 'toggle', adv: true },
    { group: 'Quality' },
    { key: 'recQuality', label: 'Quality preset', desc: 'Balanced gives crisp, readable text at a small file size.', ...seg(Object.entries(QUALITY_PRESETS).map(([k, p]) => [k, p.label])) },
    { key: 'recFormat', label: 'Video format', desc: 'WebM/VP9 gives the smallest files; MP4/H.264 plays everywhere (incl. WhatsApp, PowerPoint).', type: 'select', opts: [['auto', 'Auto'], ['webm-vp9', 'WebM · VP9'], ['webm-av1', 'WebM · AV1'], ['webm-vp8', 'WebM · VP8'], ['mp4-h264', 'MP4 · H.264']], adv: true },
    { key: 'recCountdown', label: 'Countdown', desc: '', type: 'select', opts: [[0, 'Off'], [3, '3 seconds'], [5, '5 seconds']] },
    { group: 'While recording' },
    { key: 'recShowToolbar', label: 'On-page drawing toolbar', desc: 'Pen, highlighter, arrows, boxes, spotlight, pause/stop and mic mute right on the page.', type: 'toggle' },
    { key: 'recClickRipple', label: 'Click effects', desc: 'Show a ripple where you click.', type: 'toggle' },
    { key: 'recCursorHalo', label: 'Cursor spotlight', desc: 'A soft yellow halo follows your mouse.', type: 'toggle' },
    { key: 'recInkFade', label: 'Auto-fade drawings', desc: 'Drawings disappear a few seconds after you finish them.', type: 'toggle', adv: true },
    { key: 'recWebcam', label: 'Webcam bubble', desc: 'Show your camera in a draggable circle.', type: 'toggle' }
  ]
};

let toastT = 0;
function toast(t) { const el = $('#toast'); el.innerHTML = `${icon('check')} ${t}`; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 1400); }

async function save(key, value) {
  settings[key] = value;
  await setSettings({ [key]: value });
  if (key === 'theme') applyTheme(value);
  toast('Saved');
}

function control(s) {
  const v = settings[s.key];
  const wrap = document.createElement('div');
  wrap.className = 's-ctrl';
  if (s.type === 'toggle') {
    wrap.innerHTML = '<label class="switch"><input type="checkbox"><span></span></label>';
    const i = wrap.querySelector('input'); i.checked = !!v;
    i.addEventListener('change', () => save(s.key, i.checked));
  } else if (s.type === 'seg') {
    const g = document.createElement('div'); g.className = 'seg';
    for (const [val, label] of s.opts) {
      const b = document.createElement('button'); b.textContent = label;
      b.classList.toggle('on', v === val);
      b.addEventListener('click', () => { g.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); save(s.key, val); });
      g.appendChild(b);
    }
    wrap.appendChild(g);
  } else if (s.type === 'select') {
    const sel = document.createElement('select');
    sel.innerHTML = s.opts.map(([val, label]) => `<option value="${val}">${label}</option>`).join('');
    sel.value = String(v);
    sel.addEventListener('change', () => save(s.key, typeof DEFAULTS[s.key] === 'number' ? +sel.value : sel.value));
    wrap.appendChild(sel);
  } else if (s.type === 'range') {
    wrap.innerHTML = `<div class="range-ctrl"><input type="range" min="${s.min}" max="${s.max}" step="${s.step}"><output></output></div>`;
    const i = wrap.querySelector('input'), o = wrap.querySelector('output');
    i.value = v; o.textContent = `${v}${s.unit || ''}`;
    i.addEventListener('input', () => { o.textContent = `${i.value}${s.unit || ''}`; });
    i.addEventListener('change', () => save(s.key, +i.value));
  } else if (s.type === 'color') {
    wrap.innerHTML = '<input type="color">';
    const i = wrap.querySelector('input'); i.value = v;
    i.addEventListener('change', () => save(s.key, i.value));
  }
  return wrap;
}

function filenameSetting(s, row) {
  const text = row.querySelector('.s-text');
  const ctrl = document.createElement('div'); ctrl.className = 's-ctrl';
  const input = document.createElement('input'); input.type = 'text'; input.value = settings.filenameTemplate;
  ctrl.appendChild(input);
  const prev = document.createElement('span'); prev.className = 'fn-preview';
  const tokens = document.createElement('div'); tokens.className = 'tokens';
  for (const t of ['{domain}', '{title}', '{yyyy}', '{mm}', '{dd}', '{HH}', '{MM}', '{ss}', '{ts}']) {
    const b = document.createElement('button'); b.textContent = t;
    b.addEventListener('click', () => { const p = input.selectionStart ?? input.value.length; input.value = input.value.slice(0, p) + t + input.value.slice(p); upd(); input.dispatchEvent(new Event('change')); });
    tokens.appendChild(b);
  }
  const upd = () => { prev.textContent = `→ ${buildFilename(input.value, { url: 'https://www.example.com/pricing', title: 'Pricing — Example', ext: 'png' })}`; };
  input.addEventListener('input', upd);
  input.addEventListener('change', () => save('filenameTemplate', input.value.trim() || DEFAULTS.filenameTemplate));
  upd();
  text.append(prev, tokens);
  row.appendChild(ctrl);
}

function buildPanels() {
  const nav = $('#navList'), panels = $('#panels');
  for (const sec of SECTIONS) {
    const a = document.createElement('a');
    a.href = `#${sec.id}`; a.dataset.sec = sec.id;
    a.innerHTML = `${icon(sec.icon)}<span>${sec.title}</span>`;
    nav.appendChild(a);
    const panel = document.createElement('section');
    panel.className = 'panel'; panel.id = `panel-${sec.id}`;
    panel.dataset.title = sec.title; panel.dataset.desc = sec.desc;
    panels.appendChild(panel);

    if (SCHEMA[sec.id]) {
      let group = null;
      for (const s of SCHEMA[sec.id]) {
        if (s.group) {
          group = document.createElement('div'); group.className = 'group';
          group.innerHTML = `<div class="group-title">${s.group}</div>`;
          panel.appendChild(group);
          continue;
        }
        const row = document.createElement('div');
        row.className = `setting${s.adv ? ' adv' : ''}`;
        row.dataset.search = `${s.label} ${s.desc} ${sec.title}`.toLowerCase().replace(/<[^>]+>/g, '');
        row.innerHTML = `<div class="s-text"><b>${s.label}${s.adv ? ' <span class="tag">Advanced</span>' : ''}${s.tag ? ` <span class="tag">${s.tag}</span>` : ''}</b>${s.desc ? `<small>${s.desc}</small>` : ''}</div>`;
        if (s.type === 'filename') filenameSetting(s, row);
        else row.appendChild(control(s));
        group.appendChild(row);
      }
    }
  }
  buildShortcuts($('#panel-shortcuts'));
  buildStorage($('#panel-storage'));
  buildAbout($('#panel-about'));
}

async function buildShortcuts(panel) {
  const cmds = await chrome.commands.getAll();
  const names = { _execute_action: 'Open the Nifa Capture menu' };
  const g = document.createElement('div'); g.className = 'group';
  g.innerHTML = `<div class="group-title">Global shortcuts</div><table class="shortcuts">${cmds.map((c) => `<tr><td>${names[c.name] || c.description}</td><td>${c.shortcut ? c.shortcut.split('+').map((k) => `<kbd>${k}</kbd>`).join(' + ') : '<span class="muted">Not set</span>'}</td></tr>`).join('')}</table>
    <div class="btn-row" style="padding-top:14px"><button class="btn primary" id="editShortcuts">${icon('keyboard')} Change shortcuts</button></div>`;
  panel.appendChild(g);
  const e = document.createElement('div'); e.className = 'group';
  const keys = [['V', 'Select'], ['C', 'Crop'], ['A', 'Arrow'], ['R', 'Rectangle'], ['O', 'Ellipse'], ['L', 'Line'], ['P', 'Pen'], ['M', 'Highlighter'], ['Y', 'Highlight box'], ['T', 'Text'], ['N', 'Numbered step'], ['B', 'Blur'], ['X', 'Pixelate'], ['D', 'Redact'], ['F', 'Spotlight'], ['G', 'Magnifier'], ['K', 'Measure'], ['I', 'Color picker'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Ctrl+S', 'Save'], ['Ctrl+Shift+C', 'Copy image'], ['Ctrl+D', 'Duplicate'], ['Shift (while drawing)', 'Straight lines / perfect squares'], ['Space + drag', 'Pan'], ['Ctrl + wheel', 'Zoom']];
  e.innerHTML = `<div class="group-title">Editor</div><table class="shortcuts">${keys.map(([k, d]) => `<tr><td>${d}</td><td>${k.split(' / ').map((x) => `<kbd>${x}</kbd>`).join(' / ')}</td></tr>`).join('')}</table>`;
  panel.appendChild(e);
  panel.querySelector('#editShortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}

async function buildStorage(panel) {
  const g = document.createElement('div'); g.className = 'group';
  panel.appendChild(g);
  const render = async () => {
    const items = await listCaptures(10000);
    const imgs = items.filter((i) => i.type === 'image'), vids = items.filter((i) => i.type === 'video');
    const size = items.reduce((s, i) => s + (i.size || 0), 0);
    g.innerHTML = `<div class="group-title">Library</div>
      <div class="stat-row"><div class="stat"><b>${imgs.length}</b><small>Screenshots</small></div><div class="stat"><b>${vids.length}</b><small>Recordings</small></div><div class="stat"><b>${formatBytes(size)}</b><small>Used on disk</small></div></div>
      <div class="btn-row"><a class="btn primary" href="../library/library.html" target="_blank">${icon('library')} Open library</a><button class="btn danger" id="clearLib">${icon('trash')} Delete all captures</button></div>`;
    g.querySelector('#clearLib').addEventListener('click', async () => {
      if (!confirm(`Delete all ${items.length} captures? This cannot be undone.`)) return;
      await clearCaptures(); toast('Library cleared'); render();
    });
  };
  render();
  const b = document.createElement('div'); b.className = 'group';
  b.innerHTML = `<div class="group-title">Settings backup</div>
    <div class="setting"><div class="s-text"><b>Export / import settings</b><small>Move your configuration to another computer.</small></div>
    <div class="s-ctrl"><button class="btn ghost" id="exportS">Export</button><button class="btn ghost" id="importS">Import</button><input type="file" id="importFile" accept="application/json" hidden></div></div>
    <div class="setting"><div class="s-text"><b>Reset to defaults</b><small>Restores every option on this page.</small></div><div class="s-ctrl"><button class="btn danger" id="resetS">Reset</button></div></div>`;
  panel.appendChild(b);
  b.querySelector('#exportS').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'nifa-capture-settings.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  b.querySelector('#importS').addEventListener('click', () => b.querySelector('#importFile').click());
  b.querySelector('#importFile').addEventListener('change', async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const clean = Object.fromEntries(Object.entries(data).filter(([k]) => k in DEFAULTS));
      await setSettings(clean); toast('Settings imported'); setTimeout(() => location.reload(), 600);
    } catch { alert('This file is not a valid settings backup.'); }
  });
  b.querySelector('#resetS').addEventListener('click', async () => {
    if (!confirm('Reset all settings to their defaults?')) return;
    await resetSettings(); location.reload();
  });
}

function buildAbout(panel) {
  const f = [
    ['area', 'Area, element, visible & full page', 'Select with auto-scroll, pick any DOM element, or capture entire pages with sticky-header handling.'],
    ['snow', 'Freeze hover menus', 'Keep dropdowns and hover states open while you capture — even CSS-only menus.'],
    ['sparkles', 'Pixel-perfect engine', 'Retina 2×/3× output and responsive widths through Chrome DevTools rendering.'],
    ['edit', 'Pro annotation editor', 'Arrows, boxes, text, steps, blur, pixelate, spotlight, magnifier, measure, color picker and more.'],
    ['download', 'PNG, JPG, WebP & PDF', 'Lossless images or multi-page PDF in A4/Letter or one long page.'],
    ['video', 'Screen recorder', 'Tab, window (with address bar) or full screen; mic + system audio mixing; live drawing.'],
    ['monitor', 'Screen & app screenshots', 'Capture any window or display — not just web pages.'],
    ['library', 'Private library', 'Everything stays on your computer. No account, no uploads.']
  ];
  panel.innerHTML = `<div class="group"><div class="group-title">Features</div><div class="features">${f.map(([i, t, d]) => `<div class="feature">${icon(i)}<div><b>${t}</b>${d}</div></div>`).join('')}</div></div>`;
}

function show(id) {
  if (!SECTIONS.some((s) => s.id === id)) id = 'general';
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('on', p.id === `panel-${id}`));
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.sec === id));
  const p = $(`#panel-${id}`);
  $('#pageTitle').textContent = p.dataset.title;
  $('#pageDesc').textContent = p.dataset.desc;
}

(async function init() {
  settings = await getSettings();
  applyTheme(settings.theme);
  $('#version').textContent = `Version ${chrome.runtime.getManifest().version}`;
  buildPanels();
  hydrateIcons();
  initTooltips($('#tip'));

  const adv = settings.uiMode === 'advanced';
  $('#advToggle').checked = adv;
  document.body.classList.toggle('advanced', adv);
  $('#advToggle').addEventListener('change', (e) => {
    document.body.classList.toggle('advanced', e.target.checked);
    save('uiMode', e.target.checked ? 'advanced' : 'simple');
  });

  let hash = location.hash.slice(1);
  if (hash === 'welcome') { $('#welcome').hidden = false; hash = 'general'; }
  $('#closeWelcome').addEventListener('click', () => { $('#welcome').hidden = true; });
  show(hash);
  addEventListener('hashchange', () => show(location.hash.slice(1)));

  $('#search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.body.classList.toggle('searching', !!q);
    if (q && !document.body.classList.contains('advanced')) document.body.classList.add('advanced', 'search-adv');
    if (!q && document.body.classList.contains('search-adv')) document.body.classList.remove('advanced', 'search-adv');
    document.querySelectorAll('.setting[data-search]').forEach((r) => r.classList.toggle('hidden-search', !!q && !r.dataset.search.includes(q)));
    document.querySelectorAll('.group').forEach((g) => {
      const rows = g.querySelectorAll('.setting[data-search]');
      if (rows.length) g.style.display = q && ![...rows].some((r) => !r.classList.contains('hidden-search')) ? 'none' : '';
    });
    if (!q) show(location.hash.slice(1));
  });
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'sync' && c.theme) applyTheme(c.theme.newValue); });
})();
