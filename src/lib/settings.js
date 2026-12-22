// Shared settings: defaults + helpers. Used by the service worker and every extension page.

export const DEFAULTS = {
  // General
  theme: 'auto',               // auto | light | dark
  uiMode: 'simple',            // simple | advanced (options page density)
  afterCapture: 'editor',      // editor | download
  autoCopy: false,             // copy the capture to the clipboard when the editor opens
  filenameTemplate: '{domain}_{yyyy}-{mm}-{dd}_{HH}-{MM}-{ss}',
  askWhereToSave: false,
  keepHistory: true,
  historyLimit: 60,
  playSound: true,

  // Screenshot
  imageFormat: 'png',          // png | jpg | webp
  jpgQuality: 92,
  captureEngine: 'stitch',     // stitch | devtools
  scaleFactor: 0,              // 0 = native devicePixelRatio, else 1 | 2 | 3 (devtools engine)
  emulateWidth: 0,             // 0 = current window width (devtools engine)
  hideFixed: true,             // hide sticky/fixed elements while scrolling
  hideScrollbars: true,
  preloadLazy: true,           // scroll through the page first to trigger lazy images
  scrollDelay: 350,            // ms to wait after each scroll step
  maxPageHeight: 30000,        // CSS px safety cap
  delaySeconds: 3,
  captureInnerScroll: true,    // detect apps whose content scrolls inside a container
  pauseAnimations: false,

  // Editor
  defaultColor: '#ff3b5c',
  defaultStroke: 4,
  defaultFont: 22,
  autoStepNumbers: true,
  pdfPaper: 'single',          // single | a4 | letter
  pdfQuality: 'lossless',      // lossless | high
  beautifyDefault: false,

  // Recording
  recSource: 'tab',            // tab | window | screen
  recMic: true,
  recSystemAudio: true,
  recMicDeviceId: '',
  recQuality: 'balanced',      // compact | balanced | high | ultra | custom
  recCustomHeight: 1080,
  recCustomFps: 30,
  recCustomKbps: 3000,
  recFormat: 'auto',           // auto | webm-vp9 | webm-av1 | webm-vp8 | mp4-h264
  recCountdown: 3,
  recShowToolbar: true,
  recClickRipple: true,
  recCursorHalo: false,
  recWebcam: false,
  recNoiseSuppression: true,
  recInkFade: false
};

export const QUALITY_PRESETS = {
  compact:  { label: 'Compact',  height: 720,  fps: 24, kbps: 1200, note: 'Smallest files — great for quick shares' },
  balanced: { label: 'Balanced', height: 1080, fps: 30, kbps: 2800, note: 'Crisp text, small size (recommended)' },
  high:     { label: 'High',     height: 1440, fps: 30, kbps: 5500, note: 'Sharper for detailed UI work' },
  ultra:    { label: 'Ultra',    height: 2160, fps: 60, kbps: 12000, note: 'Native/4K, 60 fps — larger files' }
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(null);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}

export async function resetSettings() {
  await chrome.storage.sync.clear();
}

export function applyTheme(theme) {
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

const pad = (n) => String(n).padStart(2, '0');

export function buildFilename(template, { url = '', title = '', ext = 'png', date = new Date() } = {}) {
  let domain = 'capture';
  try { domain = new URL(url).hostname.replace(/^www\./, '') || 'capture'; } catch { /* ignore */ }
  const map = {
    domain, title: title || domain,
    yyyy: date.getFullYear(), mm: pad(date.getMonth() + 1), dd: pad(date.getDate()),
    HH: pad(date.getHours()), MM: pad(date.getMinutes()), ss: pad(date.getSeconds()),
    ts: date.getTime()
  };
  let name = (template || DEFAULTS.filenameTemplate).replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 150) || 'capture';
  return `${name}.${ext}`;
}

export function formatBytes(b) {
  if (!b && b !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(b < 10 && i ? 1 : 0)} ${u[i]}`;
}

export function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
