// Nifa Capture — annotation editor
import { getSettings, applyTheme, buildFilename, formatBytes } from '../lib/settings.js';
import { getCapture, putCapture, makeThumb } from '../lib/db.js';
import { canvasToPdf } from '../lib/pdf.js';
import { icon, hydrateIcons, initTooltips } from '../shared/icons.js';

const $ = (s) => document.querySelector(s);
const view = $('#view');
const vctx = view.getContext('2d');
const stage = $('#stage');
const textEditor = $('#textEditor');
const params = new URLSearchParams(location.search);

let settings;
let U = 1;                 // UI unit: image px per CSS px of the original page (devicePixelRatio of the capture)
let RS = 1;                // current render scale (device px per image px) — used for shadows
let baseVer = 0;
const cam = { zoom: 1, ox: 0, oy: 0 };
const doc = {
  base: null,
  objects: [],
  frame: { enabled: false, bg: 0, padding: 64, radius: 12, shadow: 40, aspect: 'auto', browser: 'none' },
  meta: { url: '', title: '', createdAt: Date.now(), note: '', id: null, size: 0, mode: '' }
};
let tool = 'select';
let selId = null;
let hoverId = null;
let drag = null;
let crop = null;           // { x, y, w, h } while crop tool is active
let editingText = null;
let spaceDown = false;
let nextId = 1;
const hist = { stack: [], index: -1 };

// ------------------------------------------------------------------ tool & property definitions
const TOOLS = [
  { id: 'select', icon: 'cursor', key: 'V', name: 'Select & move' },
  { id: 'hand', icon: 'hand', key: 'H', name: 'Pan (or hold Space)' },
  { id: 'crop', icon: 'crop', key: 'C', name: 'Crop' },
  '|',
  { id: 'arrow', icon: 'arrow', key: 'A', name: 'Arrow' },
  { id: 'rect', icon: 'rect', key: 'R', name: 'Rectangle / box' },
  { id: 'ellipse', icon: 'ellipse', key: 'O', name: 'Ellipse / circle' },
  { id: 'line', icon: 'line', key: 'L', name: 'Straight line' },
  { id: 'pen', icon: 'pen', key: 'P', name: 'Pen (freehand)' },
  { id: 'marker', icon: 'marker', key: 'M', name: 'Highlighter pen' },
  { id: 'highlight', icon: 'highlight', key: 'Y', name: 'Highlight box' },
  { id: 'text', icon: 'text', key: 'T', name: 'Text' },
  { id: 'step', icon: 'step', key: 'N', name: 'Numbered step' },
  '|',
  { id: 'blur', icon: 'blur', key: 'B', name: 'Blur (hide sensitive info)' },
  { id: 'pixelate', icon: 'pixelate', key: 'X', name: 'Pixelate' },
  { id: 'redact', icon: 'redact', key: 'D', name: 'Redact (solid box)' },
  { id: 'spotlight', icon: 'spotlight', key: 'F', name: 'Spotlight (dim everything else)' },
  { id: 'magnify', icon: 'magnify', key: 'G', name: 'Magnifier' },
  '|',
  { id: 'measure', icon: 'measure', key: 'K', name: 'Measure distance (px)' },
  { id: 'eyedropper', icon: 'eyedropper', key: 'I', name: 'Pick color (copies HEX)' }
];
const BOX_TYPES = new Set(['rect', 'ellipse', 'highlight', 'blur', 'pixelate', 'redact', 'spotlight', 'magnify']);
const LINE_TYPES = new Set(['line', 'arrow', 'measure']);
const PATH_TYPES = new Set(['pen', 'marker']);
const DRAW_TOOLS = new Set([...BOX_TYPES, ...LINE_TYPES, ...PATH_TYPES]);

const COLORS = ['#ff3b5c', '#ff9f0a', '#ffd60a', '#30d158', '#22d3ee', '#0a84ff', '#7c3aed', '#ff2d92', '#ffffff', '#8e8e93', '#111111'];

const defaults = () => {
  const c = settings.defaultColor, w = settings.defaultStroke;
  return {
    arrow: { color: c, width: w, dash: 'solid', head: 'filled', opacity: 1, shadow: true },
    rect: { color: c, width: w, dash: 'solid', fill: 'none', radius: 6, opacity: 1, shadow: true },
    ellipse: { color: c, width: w, dash: 'solid', fill: 'none', opacity: 1, shadow: true },
    line: { color: c, width: w, dash: 'solid', opacity: 1, shadow: true },
    pen: { color: c, width: w, opacity: 1, shadow: false },
    marker: { color: '#ffd60a', width: 18, opacity: 0.45 },
    highlight: { color: '#ffd60a', opacity: 0.4 },
    text: { color: c, fontSize: settings.defaultFont, bold: true, bg: 'none', opacity: 1, shadow: false },
    step: { color: c, size: 30 },
    blur: { strength: 12 },
    pixelate: { strength: 10 },
    redact: { color: '#111111' },
    spotlight: { opacity: 0.6, shape: 'rect' },
    magnify: { zoom: 2 },
    measure: { color: '#ff3b5c', width: 2 }
  };
};
let toolProps = {};

const CTRL = {
  color: { kind: 'color', key: 'color' },
  width: { kind: 'range', key: 'width', min: 1, max: 40, step: 1, label: 'Size' },
  dash: { kind: 'seg', key: 'dash', label: 'Style', opts: [['solid', '━', 'Solid'], ['dash', '╍', 'Dashed'], ['dot', '⋯', 'Dotted']] },
  head: { kind: 'seg', key: 'head', label: 'Head', opts: [['filled', '➤', 'Filled head'], ['open', '›', 'Open head'], ['double', '⇄', 'Both ends'], ['none', '—', 'No head']] },
  fill: { kind: 'seg', key: 'fill', label: 'Fill', opts: [['none', 'None'], ['tint', 'Tint'], ['solid', 'Solid']] },
  radius: { kind: 'range', key: 'radius', min: 0, max: 40, step: 1, label: 'Radius' },
  opacity: { kind: 'range', key: 'opacity', min: 10, max: 100, step: 1, label: 'Opacity', scale: 100, fmt: (v) => `${v}%` },
  shadow: { kind: 'toggle', key: 'shadow', icon: 'shadow', tip: 'Drop shadow' },
  fontSize: { kind: 'range', key: 'fontSize', min: 10, max: 140, step: 1, label: 'Font' },
  bold: { kind: 'toggle', key: 'bold', icon: 'bold', tip: 'Bold' },
  textBg: { kind: 'seg', key: 'bg', label: 'Style', opts: [['none', 'Plain'], ['solid', 'Label'], ['outline', 'Outline']] },
  size: { kind: 'range', key: 'size', min: 16, max: 90, step: 1, label: 'Size' },
  strength: { kind: 'range', key: 'strength', min: 2, max: 40, step: 1, label: 'Strength' },
  shape: { kind: 'seg', key: 'shape', label: 'Shape', opts: [['rect', 'Rectangle'], ['ellipse', 'Ellipse']] },
  darkness: { kind: 'range', key: 'opacity', min: 10, max: 95, step: 1, label: 'Darkness', scale: 100, fmt: (v) => `${v}%` },
  zoom: { kind: 'range', key: 'zoom', min: 1.5, max: 6, step: 0.5, label: 'Zoom', fmt: (v) => `${v}×` }
};
const PANELS = {
  arrow: ['color', 'width', 'dash', 'head', 'opacity', 'shadow'],
  rect: ['color', 'width', 'dash', 'fill', 'radius', 'opacity', 'shadow'],
  ellipse: ['color', 'width', 'dash', 'fill', 'opacity', 'shadow'],
  line: ['color', 'width', 'dash', 'opacity', 'shadow'],
  pen: ['color', 'width', 'opacity', 'shadow'],
  marker: ['color', 'width', 'opacity'],
  highlight: ['color', 'opacity'],
  text: ['color', 'fontSize', 'textBg', 'bold', 'opacity', 'shadow'],
  step: ['color', 'size'],
  blur: ['strength'],
  pixelate: ['strength'],
  redact: ['color'],
  spotlight: ['shape', 'darkness'],
  magnify: ['zoom'],
  measure: ['color', 'width']
};
const HINTS = {
  select: 'Click an annotation to edit it · drag empty space to pan · <kbd>Ctrl</kbd>+wheel to zoom · double-click text to edit',
  hand: 'Drag to move around the image',
  crop: 'Drag to choose the crop area, then press <kbd>Enter</kbd> or “Apply crop”',
  eyedropper: 'Click anywhere on the image to pick a color — the HEX value is copied',
  step: 'Click to drop numbered markers — they count up automatically',
  text: 'Click to add text · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> or click outside to finish'
};

const BACKGROUNDS = [
  { g: ['#7c3aed', '#2563eb'] }, { g: ['#ec4899', '#f97316'] }, { g: ['#06b6d4', '#3b82f6'] }, { g: ['#10b981', '#84cc16'] },
  { g: ['#f59e0b', '#ef4444'] }, { g: ['#334155', '#0f172a'] }, { g: ['#e0e7ff', '#fae8ff'] }, { g: ['#fdf2f8', '#ecfeff'] },
  { s: '#ffffff' }, { s: '#eef2f7' }, { s: '#111827' }, { t: true }
];

// ------------------------------------------------------------------ utils
const uid = () => `o${nextId++}`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const getObj = (id) => doc.objects.find((o) => o.id === id);
const clone = (v) => JSON.parse(JSON.stringify(v, (k, val) => (k.startsWith('_') ? undefined : val)));
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function hexToRgb(hex) { const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgba(hex, a) { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; }
function isLight(hex) { const [r, g, b] = hexToRgb(hex); return (r * 299 + g * 587 + b * 114) / 1000 > 165; }
const toHex = (r, g, b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const RTL_RE = /[֐-ࣿיִ-ﻼ]/;

let toastTimer = 0;
function toast(html, ms = 2200) {
  const t = $('#toast');
  t.innerHTML = html; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ------------------------------------------------------------------ geometry
function norm(o) {
  if (o.w < 0) { o.x += o.w; o.w = -o.w; }
  if (o.h < 0) { o.y += o.h; o.h = -o.h; }
}

const measureCtx = document.createElement('canvas').getContext('2d');
function fontOf(o) { return `${o.bold ? 700 : 500} ${o.fontSize * U}px "Segoe UI Variable Text","Segoe UI",Inter,Tahoma,system-ui,sans-serif`; }
function textLayout(o) {
  measureCtx.font = fontOf(o);
  const lines = String(o.text || '').split('\n');
  const lh = o.fontSize * U * 1.25;
  const widths = lines.map((l) => measureCtx.measureText(l || ' ').width);
  const pad = o.bg === 'solid' ? o.fontSize * U * 0.35 : 0;
  const w = Math.max(...widths, 4) + pad * 2, h = lines.length * lh + pad * 2;
  return { lines, widths, lh, pad, w, h };
}

function bbox(o) {
  if (BOX_TYPES.has(o.type)) return { x: Math.min(o.x, o.x + o.w), y: Math.min(o.y, o.y + o.h), w: Math.abs(o.w), h: Math.abs(o.h) };
  if (LINE_TYPES.has(o.type)) return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
  if (PATH_TYPES.has(o.type)) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of o.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  if (o.type === 'text') { const l = textLayout(o); return { x: o.x, y: o.y, w: l.w, h: l.h }; }
  if (o.type === 'step') { const r = (o.size * U) / 2; return { x: o.x - r, y: o.y - r, w: r * 2, h: r * 2 }; }
  return { x: 0, y: 0, w: 0, h: 0 };
}

function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hit(o, p) {
  const tol = 6 / cam.zoom;
  const lw = ((o.width || 0) * U) / 2;
  if (LINE_TYPES.has(o.type)) return distSeg(p.x, p.y, o.x1, o.y1, o.x2, o.y2) <= tol + lw;
  if (PATH_TYPES.has(o.type)) {
    const pts = o.points;
    if (pts.length === 1) return Math.hypot(p.x - pts[0][0], p.y - pts[0][1]) <= tol + lw;
    for (let i = 1; i < pts.length; i++) if (distSeg(p.x, p.y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= tol + lw) return true;
    return false;
  }
  const b = bbox(o);
  if (o.type === 'step') return Math.hypot(p.x - o.x, p.y - o.y) <= b.w / 2 + tol;
  return p.x >= b.x - tol - lw && p.x <= b.x + b.w + tol + lw && p.y >= b.y - tol - lw && p.y <= b.y + b.h + tol + lw;
}

function topHit(p) {
  for (let i = doc.objects.length - 1; i >= 0; i--) {
    const o = doc.objects[i];
    if (o._editing) continue;
    if (hit(o, p)) return o;
  }
  return null;
}

function handlesOf(o) {
  if (LINE_TYPES.has(o.type)) return [{ id: 'p1', x: o.x1, y: o.y1 }, { id: 'p2', x: o.x2, y: o.y2 }];
  if (BOX_TYPES.has(o.type)) {
    const b = bbox(o);
    return [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]]
      .map(([id, fx, fy]) => ({ id, x: b.x + b.w * fx, y: b.y + b.h * fy }));
  }
  if (o.type === 'text') { const b = bbox(o); return [{ id: 'font', x: b.x + b.w, y: b.y + b.h }]; }
  return [];
}

function handleAt(o, p) {
  const r = 7 / cam.zoom;
  return handlesOf(o).find((h) => Math.abs(h.x - p.x) <= r && Math.abs(h.y - p.y) <= r) || null;
}

function translate(o, dx, dy) {
  if (BOX_TYPES.has(o.type) || o.type === 'text' || o.type === 'step') { o.x += dx; o.y += dy; }
  else if (LINE_TYPES.has(o.type)) { o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; }
  else if (PATH_TYPES.has(o.type)) o.points = o.points.map(([x, y]) => [x + dx, y + dy]);
}

function transformObjects(fn, scale = 1) {
  for (const o of doc.objects) {
    if (BOX_TYPES.has(o.type)) {
      const a = fn(o.x, o.y), b = fn(o.x + o.w, o.y + o.h);
      o.x = Math.min(a[0], b[0]); o.y = Math.min(a[1], b[1]); o.w = Math.abs(b[0] - a[0]); o.h = Math.abs(b[1] - a[1]);
    } else if (LINE_TYPES.has(o.type)) {
      [o.x1, o.y1] = fn(o.x1, o.y1); [o.x2, o.y2] = fn(o.x2, o.y2);
    } else if (PATH_TYPES.has(o.type)) o.points = o.points.map(([x, y]) => fn(x, y));
    else if (o.type === 'text' || o.type === 'step') [o.x, o.y] = fn(o.x, o.y);
    o._fx = null;
  }
  if (scale !== 1) U *= scale;
}

// ------------------------------------------------------------------ frame (background / browser window)
function frameGeom() {
  const W = doc.base.width, H = doc.base.height, f = doc.frame;
  if (!f.enabled) return { x0: 0, y0: 0, w: W, h: H, barH: 0, pad: 0 };
  const pad = Math.round(f.padding * U);
  const barH = f.browser !== 'none' ? Math.round(40 * U) : 0;
  let x0 = -pad, y0 = -barH - pad, w = W + pad * 2, h = H + barH + pad * 2;
  if (f.aspect !== 'auto') {
    const ratio = +f.aspect;
    if (w / h < ratio) { const nw = Math.round(h * ratio); x0 -= (nw - w) / 2; w = nw; }
    else { const nh = Math.round(w / ratio); y0 -= (nh - h) / 2; h = nh; }
  }
  return { x0, y0, w, h, barH, pad };
}

function drawFrame(ctx, g) {
  const f = doc.frame, W = doc.base.width, H = doc.base.height;
  const bg = BACKGROUNDS[f.bg] || BACKGROUNDS[0];
  if (!bg.t) {
    if (bg.s) ctx.fillStyle = bg.s;
    else {
      const grad = ctx.createLinearGradient(g.x0, g.y0, g.x0 + g.w, g.y0 + g.h);
      grad.addColorStop(0, bg.g[0]); grad.addColorStop(1, bg.g[1]);
      ctx.fillStyle = grad;
    }
    ctx.fillRect(g.x0, g.y0, g.w, g.h);
  }
  const r = f.radius * U;
  const wy = -g.barH;
  if (f.shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${0.18 + f.shadow / 250})`;
    ctx.shadowBlur = f.shadow * U * RS;
    ctx.shadowOffsetY = f.shadow * 0.35 * U * RS;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.roundRect(0, wy, W, H + g.barH, r); ctx.fill();
    ctx.restore();
  }
  if (g.barH) {
    const dark = f.browser === 'dark';
    ctx.save();
    ctx.beginPath(); ctx.roundRect(0, wy, W, g.barH + r + 1, [r, r, 0, 0]); ctx.clip();
    ctx.fillStyle = dark ? '#24242e' : '#e9e9f0';
    ctx.fillRect(0, wy, W, g.barH + r);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc((18 + i * 20) * U, wy + g.barH / 2, 6 * U, 0, Math.PI * 2); ctx.fill();
    });
    const pillX = 90 * U, pillW = Math.max(60 * U, W - 180 * U), pillH = 24 * U;
    ctx.fillStyle = dark ? '#383846' : '#ffffff';
    ctx.beginPath(); ctx.roundRect(pillX, wy + (g.barH - pillH) / 2, pillW, pillH, pillH / 2); ctx.fill();
    let label = doc.meta.url || doc.meta.title || '';
    try { const u = new URL(doc.meta.url); label = u.host + (u.pathname === '/' ? '' : u.pathname); } catch { /* keep */ }
    ctx.fillStyle = dark ? '#b8b8c8' : '#5b5b70';
    ctx.font = `500 ${12.5 * U}px "Segoe UI",Inter,system-ui,sans-serif`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    let txt = label;
    while (txt.length > 4 && ctx.measureText(txt).width > pillW - 24 * U) txt = `${txt.slice(0, -2)}`;
    if (txt !== label) txt += '…';
    ctx.fillText(txt, pillX + pillW / 2, wy + g.barH / 2 + 0.5);
    ctx.restore();
  }
}

// ------------------------------------------------------------------ effects cache (blur / pixelate)
function effectCanvas(o) {
  const b = bbox(o);
  const key = `${b.x}|${b.y}|${b.w}|${b.h}|${o.strength}|${baseVer}|${o.type}`;
  if (o._fx && o._fxKey === key) return o._fx;
  const w = Math.max(1, Math.round(b.w)), h = Math.max(1, Math.round(b.h));
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (o.type === 'blur') {
    const s = o.strength * U, pad = Math.ceil(s * 2.5);
    ctx.filter = `blur(${s}px)`;
    ctx.drawImage(doc.base, b.x - pad, b.y - pad, w + pad * 2, h + pad * 2, -pad, -pad, w + pad * 2, h + pad * 2);
    // second pass hides text strongly even at low strength
    ctx.filter = 'none';
  } else {
    const block = Math.max(2, o.strength * U);
    const sw = Math.max(1, Math.ceil(w / block)), sh = Math.max(1, Math.ceil(h / block));
    const small = makeCanvas(sw, sh);
    const sctx = small.getContext('2d');
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(doc.base, b.x, b.y, w, h, 0, 0, sw, sh);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, sw, sh, 0, 0, sw * block, sh * block);
  }
  o._fx = c; o._fxKey = key;
  return c;
}

// ------------------------------------------------------------------ drawing
function applyStroke(ctx, o) {
  const lw = o.width * U;
  ctx.lineWidth = lw;
  ctx.strokeStyle = o.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (o.dash === 'dash') ctx.setLineDash([lw * 3, lw * 2.2]);
  else if (o.dash === 'dot') ctx.setLineDash([0.01, lw * 2.2]);
  else ctx.setLineDash([]);
}

function applyShadow(ctx, o) {
  if (!o.shadow) return;
  ctx.shadowColor = 'rgba(0,0,0,.35)';
  ctx.shadowBlur = 6 * U * RS;
  ctx.shadowOffsetY = 2 * U * RS;
}

function arrowHead(ctx, x1, y1, x2, y2, o, filled) {
  const lw = o.width * U;
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.max(12 * U, lw * 3.4);
  const spread = 0.42;
  const ax = x2 - len * Math.cos(ang - spread), ay = y2 - len * Math.sin(ang - spread);
  const bx = x2 - len * Math.cos(ang + spread), by = y2 - len * Math.sin(ang + spread);
  ctx.setLineDash([]);
  if (filled) {
    ctx.fillStyle = o.color;
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(ax, ay); ctx.lineTo(bx, by); ctx.closePath(); ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(x2, y2); ctx.lineTo(bx, by); ctx.stroke();
  }
  return len;
}

function drawPath(ctx, pts) {
  ctx.beginPath();
  if (pts.length === 1) { ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[0][0] + 0.01, pts[0][1]); return; }
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const l = pts[pts.length - 1];
  ctx.lineTo(l[0], l[1]);
}

function drawText(ctx, o) {
  const L = textLayout(o);
  ctx.font = fontOf(o);
  ctx.textBaseline = 'top';
  if (o.bg === 'solid') {
    ctx.save();
    applyShadow(ctx, o);
    ctx.fillStyle = o.color;
    ctx.beginPath(); ctx.roundRect(o.x, o.y, L.w, L.h, Math.min(L.pad * 1.2, 10 * U)); ctx.fill();
    ctx.restore();
  }
  const fg = o.bg === 'solid' ? (isLight(o.color) ? '#111' : '#fff') : o.color;
  L.lines.forEach((line, i) => {
    const rtl = RTL_RE.test(line);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = rtl ? 'right' : 'left';
    const x = rtl ? o.x + L.w - L.pad : o.x + L.pad;
    const y = o.y + L.pad + i * L.lh + (L.lh - o.fontSize * U) / 2;
    if (o.bg === 'outline') {
      ctx.save();
      ctx.lineWidth = o.fontSize * U * 0.2; ctx.lineJoin = 'round';
      ctx.strokeStyle = isLight(o.color) ? 'rgba(0,0,0,.85)' : '#fff';
      ctx.strokeText(line, x, y);
      ctx.restore();
    }
    ctx.save();
    if (o.bg !== 'solid') applyShadow(ctx, o);
    ctx.fillStyle = fg;
    ctx.fillText(line, x, y);
    ctx.restore();
  });
  ctx.direction = 'ltr';
}

function drawObject(ctx, o) {
  if (o._editing) return;
  ctx.save();
  ctx.globalAlpha = o.opacity ?? 1;
  switch (o.type) {
    case 'rect': {
      const b = bbox(o);
      applyShadow(ctx, o);
      applyStroke(ctx, o);
      ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(o.radius * U, b.w / 2, b.h / 2));
      if (o.fill !== 'none') { ctx.fillStyle = o.fill === 'tint' ? rgba(o.color, 0.18) : o.color; ctx.fill(); ctx.shadowColor = 'transparent'; }
      ctx.stroke();
      break;
    }
    case 'ellipse': {
      const b = bbox(o);
      applyShadow(ctx, o);
      applyStroke(ctx, o);
      ctx.beginPath(); ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
      if (o.fill !== 'none') { ctx.fillStyle = o.fill === 'tint' ? rgba(o.color, 0.18) : o.color; ctx.fill(); ctx.shadowColor = 'transparent'; }
      ctx.stroke();
      break;
    }
    case 'line': case 'arrow': {
      applyShadow(ctx, o);
      applyStroke(ctx, o);
      let { x1, y1, x2, y2 } = o;
      const head = o.type === 'arrow' ? o.head : 'none';
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const hl = Math.max(12 * U, o.width * U * 3.4) * 0.75;
      let sx = x1, sy = y1, ex = x2, ey = y2;
      if (head === 'filled' || head === 'double') { ex = x2 - ((x2 - x1) / len) * hl; ey = y2 - ((y2 - y1) / len) * hl; }
      if (head === 'double') { sx = x1 + ((x2 - x1) / len) * hl; sy = y1 + ((y2 - y1) / len) * hl; }
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
      if (head === 'filled' || head === 'double') arrowHead(ctx, x1, y1, x2, y2, o, true);
      if (head === 'double') arrowHead(ctx, x2, y2, x1, y1, o, true);
      if (head === 'open') arrowHead(ctx, x1, y1, x2, y2, o, false);
      break;
    }
    case 'pen': {
      applyShadow(ctx, o);
      applyStroke(ctx, o);
      ctx.setLineDash([]);
      drawPath(ctx, o.points); ctx.stroke();
      break;
    }
    case 'marker': {
      ctx.globalCompositeOperation = 'multiply';
      applyStroke(ctx, o);
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
      drawPath(ctx, o.points); ctx.stroke();
      break;
    }
    case 'highlight': {
      const b = bbox(o);
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = o.color;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      break;
    }
    case 'redact': {
      const b = bbox(o);
      ctx.fillStyle = o.color;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      break;
    }
    case 'blur': case 'pixelate': {
      const b = bbox(o);
      if (b.w >= 1 && b.h >= 1) ctx.drawImage(effectCanvas(o), b.x, b.y);
      break;
    }
    case 'magnify': {
      const b = bbox(o);
      const r = Math.min(b.w, b.h) / 2;
      if (r < 2) break;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2, sr = r / o.zoom;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 14 * U * RS; ctx.shadowOffsetY = 4 * U * RS;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx, cy, r + 3 * U, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      ctx.imageSmoothingEnabled = o.zoom < 3;
      ctx.drawImage(doc.base, cx - sr, cy - sr, sr * 2, sr * 2, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();
      break;
    }
    case 'measure': {
      applyStroke(ctx, o);
      ctx.setLineDash([]);
      const { x1, y1, x2, y2 } = o;
      const ang = Math.atan2(y2 - y1, x2 - x1), tick = 7 * U + o.width * U;
      const nx = Math.cos(ang + Math.PI / 2) * tick, ny = Math.sin(ang + Math.PI / 2) * tick;
      ctx.beginPath();
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      ctx.moveTo(x1 - nx, y1 - ny); ctx.lineTo(x1 + nx, y1 + ny);
      ctx.moveTo(x2 - nx, y2 - ny); ctx.lineTo(x2 + nx, y2 + ny);
      ctx.stroke();
      const dist = Math.hypot(x2 - x1, y2 - y1) / U;
      const dx = Math.abs(x2 - x1) / U, dy = Math.abs(y2 - y1) / U;
      const label = dx > 0.5 && dy > 0.5 ? `${Math.round(dist)} px  (${Math.round(dx)}×${Math.round(dy)})` : `${Math.round(dist)} px`;
      ctx.font = `700 ${12 * U}px "Segoe UI",Inter,system-ui,sans-serif`;
      const tw = ctx.measureText(label).width + 12 * U, th = 20 * U;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      ctx.fillStyle = o.color;
      ctx.beginPath(); ctx.roundRect(mx - tw / 2, my - th / 2 - 14 * U, tw, th, 6 * U); ctx.fill();
      ctx.fillStyle = isLight(o.color) ? '#111' : '#fff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, mx, my - 14 * U + 0.5);
      break;
    }
    case 'text': drawText(ctx, o); break;
    case 'step': {
      const r = (o.size * U) / 2;
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 6 * U * RS; ctx.shadowOffsetY = 2 * U * RS;
      ctx.fillStyle = o.color;
      ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = Math.max(1.5, r * 0.14); ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = isLight(o.color) ? '#111' : '#fff';
      ctx.font = `800 ${r * (String(o.n).length > 1 ? 0.95 : 1.15)}px "Segoe UI",Inter,system-ui,sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(o.n), o.x, o.y + r * 0.06);
      break;
    }
  }
  ctx.restore();
}

function drawSpotlights(ctx, spots, g) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(g.x0 - 1, g.y0 - 1, g.w + 2, g.h + 2);
  ctx.clip(); // holes reaching past the image edge must not paint outside it
  ctx.beginPath();
  ctx.rect(g.x0 - 1, g.y0 - 1, g.w + 2, g.h + 2);
  for (const s of spots) {
    const b = bbox(s);
    if (s.shape === 'ellipse') { ctx.moveTo(b.x + b.w, b.y + b.h / 2); ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2, true); }
    else { ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, b.y + b.h); ctx.lineTo(b.x + b.w, b.y + b.h); ctx.lineTo(b.x + b.w, b.y); ctx.closePath(); }
  }
  ctx.fillStyle = `rgba(0,0,0,${spots[0].opacity})`;
  ctx.fill('nonzero');
  ctx.restore();
}

/** Draws background frame, the image and all annotations (in image space). */
function drawScene(ctx, forExport, visible) {
  const g = frameGeom();
  const W = doc.base.width, H = doc.base.height;
  if (doc.frame.enabled) drawFrame(ctx, g);
  else if (!forExport) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  ctx.save();
  if (doc.frame.enabled && doc.frame.radius > 0) {
    const r = doc.frame.radius * U;
    ctx.beginPath(); ctx.roundRect(0, -g.barH, W, H + g.barH, g.barH ? [0, 0, r, r] : r); ctx.clip();
  }
  if (visible) {
    // draw only the visible part of very large images
    const x0 = clamp(Math.floor(visible.x), 0, W), y0 = clamp(Math.floor(visible.y), 0, H);
    const x1 = clamp(Math.ceil(visible.x + visible.w), 0, W), y1 = clamp(Math.ceil(visible.y + visible.h), 0, H);
    if (x1 > x0 && y1 > y0) ctx.drawImage(doc.base, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  } else ctx.drawImage(doc.base, 0, 0);
  ctx.restore();

  // effects that alter the image itself go first, then the spotlight dim, then annotations on top
  const EFFECTS = new Set(['blur', 'pixelate', 'redact']);
  for (const o of doc.objects) if (EFFECTS.has(o.type)) drawObject(ctx, o);
  const spots = doc.objects.filter((o) => o.type === 'spotlight' && !o._editing && Math.abs(o.w) > 1 && Math.abs(o.h) > 1);
  if (spots.length) drawSpotlights(ctx, spots, g);
  for (const o of doc.objects) if (!EFFECTS.has(o.type) && o.type !== 'spotlight') drawObject(ctx, o);
}

// ------------------------------------------------------------------ view rendering
let raf = 0;
function requestRender() { if (!raf) raf = requestAnimationFrame(render); }

function render() {
  raf = 0;
  const dpr = devicePixelRatio || 1;
  const w = stage.clientWidth, h = stage.clientHeight;
  if (view.width !== Math.round(w * dpr) || view.height !== Math.round(h * dpr)) { view.width = Math.round(w * dpr); view.height = Math.round(h * dpr); }
  vctx.setTransform(1, 0, 0, 1, 0, 0);
  vctx.clearRect(0, 0, view.width, view.height);
  if (!doc.base) return;
  RS = dpr * cam.zoom;
  vctx.setTransform(RS, 0, 0, RS, dpr * cam.ox, dpr * cam.oy);
  vctx.imageSmoothingEnabled = cam.zoom < 2;
  vctx.imageSmoothingQuality = 'high';
  const visible = { x: -cam.ox / cam.zoom, y: -cam.oy / cam.zoom, w: w / cam.zoom, h: h / cam.zoom };
  drawScene(vctx, false, visible);

  const px = 1 / cam.zoom;
  // hover outline
  if (hoverId && hoverId !== selId && tool === 'select') {
    const o = getObj(hoverId);
    if (o) { const b = bbox(o); vctx.strokeStyle = 'rgba(124,58,237,.6)'; vctx.lineWidth = px; vctx.setLineDash([4 * px, 3 * px]); vctx.strokeRect(b.x - 3 * px, b.y - 3 * px, b.w + 6 * px, b.h + 6 * px); vctx.setLineDash([]); }
  }
  // selection
  const s = selId && getObj(selId);
  if (s && !s._editing && !crop) {
    const b = bbox(s);
    vctx.strokeStyle = '#7c3aed'; vctx.lineWidth = 1.5 * px;
    if (!LINE_TYPES.has(s.type)) vctx.strokeRect(b.x - 4 * px, b.y - 4 * px, b.w + 8 * px, b.h + 8 * px);
    for (const hd of handlesOf(s)) {
      vctx.fillStyle = '#fff'; vctx.strokeStyle = '#7c3aed'; vctx.lineWidth = 2 * px;
      vctx.beginPath();
      if (LINE_TYPES.has(s.type)) vctx.arc(hd.x, hd.y, 5.5 * px, 0, Math.PI * 2);
      else vctx.roundRect(hd.x - 5 * px, hd.y - 5 * px, 10 * px, 10 * px, 2.5 * px);
      vctx.fill(); vctx.stroke();
    }
  }
  // crop overlay
  if (crop) {
    const W = doc.base.width, H = doc.base.height;
    const c = { ...crop }; if (c.w < 0) { c.x += c.w; c.w = -c.w; } if (c.h < 0) { c.y += c.h; c.h = -c.h; }
    vctx.save();
    vctx.fillStyle = 'rgba(0,0,0,.55)';
    vctx.beginPath(); vctx.rect(-W, -H, W * 3, H * 3); vctx.rect(c.x, c.y, c.w, c.h); vctx.fill('evenodd');
    vctx.strokeStyle = '#fff'; vctx.lineWidth = 1.5 * px; vctx.strokeRect(c.x, c.y, c.w, c.h);
    vctx.strokeStyle = 'rgba(255,255,255,.4)'; vctx.lineWidth = px;
    vctx.beginPath();
    for (const f of [1 / 3, 2 / 3]) { vctx.moveTo(c.x + c.w * f, c.y); vctx.lineTo(c.x + c.w * f, c.y + c.h); vctx.moveTo(c.x, c.y + c.h * f); vctx.lineTo(c.x + c.w, c.y + c.h * f); }
    vctx.stroke();
    vctx.fillStyle = '#fff';
    for (const hd of cropHandles(c)) vctx.fillRect(hd.x - 5 * px, hd.y - 5 * px, 10 * px, 10 * px);
    vctx.restore();
    $('#cropInfo').textContent = `${Math.round(c.w)} × ${Math.round(c.h)}`;
  }
  $('#zoomLabel').textContent = `${Math.round(cam.zoom * 100)}%`;
}

function cropHandles(c) {
  return [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]]
    .map(([id, fx, fy]) => ({ id, x: c.x + c.w * fx, y: c.y + c.h * fy }));
}

// ------------------------------------------------------------------ camera
function toImg(e) {
  const r = view.getBoundingClientRect();
  return { x: (e.clientX - r.left - cam.ox) / cam.zoom, y: (e.clientY - r.top - cam.oy) / cam.zoom };
}

function fit(mode = 'auto') {
  if (!doc.base) return;
  const g = frameGeom();
  const w = stage.clientWidth, h = stage.clientHeight, pad = 48;
  const fw = (w - pad * 2 - 56) / g.w, fh = (h - pad * 2) / g.h;
  let z;
  if (mode === 'actual') z = 1 / U;
  else if (mode === 'auto' && g.h / g.w > 2.2) z = Math.min(1 / U * 1.0, fw);     // tall pages: fit width
  else z = Math.min(fw, fh, 2);
  cam.zoom = clamp(z, 0.02, 32);
  cam.ox = (w - g.w * cam.zoom) / 2 - g.x0 * cam.zoom + 22;
  cam.oy = g.h * cam.zoom < h ? (h - g.h * cam.zoom) / 2 - g.y0 * cam.zoom : pad - g.y0 * cam.zoom;
  requestRender();
}

function zoomAt(factor, cx, cy) {
  const z = clamp(cam.zoom * factor, 0.02, 32);
  if (cx === undefined) { cx = stage.clientWidth / 2; cy = stage.clientHeight / 2; }
  cam.ox = cx - (cx - cam.ox) * (z / cam.zoom);
  cam.oy = cy - (cy - cam.oy) * (z / cam.zoom);
  cam.zoom = z;
  positionTextEditor();
  requestRender();
}

// ------------------------------------------------------------------ history
function commit() {
  hist.stack = hist.stack.slice(0, hist.index + 1);
  hist.stack.push({ base: doc.base, objects: clone(doc.objects), frame: { ...doc.frame }, U });
  if (hist.stack.length > 120) hist.stack.shift();
  hist.index = hist.stack.length - 1;
  updateChrome();
}

function restore(snap) {
  if (doc.base !== snap.base) baseVer++;
  doc.base = snap.base;
  doc.objects = clone(snap.objects);
  doc.frame = { ...snap.frame };
  U = snap.U;
  if (selId && !getObj(selId)) selId = null;
  syncFramePanel();
  updateChrome();
  requestRender();
}

function undo() { if (editingText) commitText(); if (hist.index > 0) restore(hist.stack[--hist.index]); }
function redo() { if (hist.index < hist.stack.length - 1) restore(hist.stack[++hist.index]); }

// ------------------------------------------------------------------ tools UI
function buildToolbar() {
  const tb = $('#toolbar');
  tb.innerHTML = '';
  for (const t of TOOLS) {
    if (t === '|') { const s = document.createElement('div'); s.className = 'tsep'; tb.appendChild(s); continue; }
    const b = document.createElement('button');
    b.className = 'icon-btn';
    b.dataset.tool = t.id;
    b.dataset.tip = `${t.name}  (${t.key})`;
    b.innerHTML = `${icon(t.icon)}<span class="key">${t.key}</span>`;
    b.addEventListener('click', () => setTool(t.id));
    tb.appendChild(b);
  }
}

function setTool(id) {
  if (editingText) commitText();
  if (crop && id !== 'crop') { crop = null; $('#cropBar').hidden = true; }
  tool = id;
  if (id === 'crop' && doc.base) {
    const W = doc.base.width, H = doc.base.height;
    crop = { x: 0, y: 0, w: W, h: H };
    selId = null;
    $('#cropBar').hidden = false;
  }
  if (id !== 'select' && DRAW_TOOLS.has(id) === false && id !== 'text' && id !== 'step') selId = null;
  document.querySelectorAll('.toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === id));
  updateCursor();
  buildPropbar();
  requestRender();
}

function updateCursor(p) {
  let c = 'default';
  if (spaceDown || tool === 'hand') c = drag?.kind === 'pan' ? 'grabbing' : 'grab';
  else if (tool === 'eyedropper') c = 'copy';
  else if (tool === 'text') c = 'text';
  else if (tool === 'crop') c = 'crosshair';
  else if (tool !== 'select') c = 'crosshair';
  else if (p) {
    const s = selId && getObj(selId);
    const h = s && handleAt(s, p);
    if (h) c = h.id === 'p1' || h.id === 'p2' ? 'move' : h.id === 'font' ? 'nwse-resize' : `${h.id}-resize`;
    else if (topHit(p)) c = 'move';
    else c = drag?.kind === 'pan' ? 'grabbing' : 'grab';
  }
  view.style.cursor = c;
}

function currentTarget() {
  const s = selId && getObj(selId);
  if (s) return { type: s.type, props: s, isObj: true };
  if (PANELS[tool]) return { type: tool, props: toolProps[tool], isObj: false };
  return null;
}

function buildPropbar() {
  const bar = $('#propbar');
  bar.innerHTML = '';
  const t = currentTarget();
  if (!t) {
    bar.innerHTML = `<span class="prop-hint">${HINTS[tool] || ''}</span>`;
    return;
  }
  const name = TOOLS.find((x) => x.id === t.type)?.name || t.type;
  const head = document.createElement('div');
  head.className = 'pgroup';
  head.innerHTML = `<span class="plabel" style="color:var(--text);font-size:12.5px">${t.isObj ? 'Selected · ' : ''}${name}</span>`;
  bar.appendChild(head);

  for (const key of PANELS[t.type]) {
    const c = CTRL[key];
    const g = document.createElement('div');
    g.className = 'pgroup';
    const val = t.props[c.key];
    if (c.kind === 'color') {
      for (const col of COLORS) {
        const sw = document.createElement('button');
        sw.className = `swatch${val?.toLowerCase() === col ? ' on' : ''}`;
        sw.style.background = col;
        sw.dataset.tip = col;
        sw.addEventListener('click', () => setProp('color', col, true));
        g.appendChild(sw);
      }
      const inp = document.createElement('input');
      inp.type = 'color'; inp.value = val || '#ff3b5c'; inp.dataset.tip = 'Custom color';
      inp.addEventListener('input', () => setProp('color', inp.value, false));
      inp.addEventListener('change', () => setProp('color', inp.value, true));
      g.appendChild(inp);
    } else if (c.kind === 'range') {
      const scale = c.scale || 1;
      g.innerHTML = `<span class="plabel">${c.label}</span><div class="range"><input type="range" min="${c.min}" max="${c.max}" step="${c.step || 1}"><output></output></div>`;
      const inp = g.querySelector('input'), out = g.querySelector('output');
      inp.value = Math.round(val * scale * 100) / 100;
      const fmt = (v) => (c.fmt ? c.fmt(v) : v);
      out.textContent = fmt(inp.value);
      inp.addEventListener('input', () => { out.textContent = fmt(inp.value); setProp(c.key, +inp.value / scale, false); });
      inp.addEventListener('change', () => setProp(c.key, +inp.value / scale, true));
    } else if (c.kind === 'seg') {
      g.innerHTML = `<span class="plabel">${c.label}</span>`;
      const seg = document.createElement('div'); seg.className = 'seg';
      for (const [v, label, tip] of c.opts) {
        const b = document.createElement('button');
        b.textContent = label; if (tip) b.dataset.tip = tip;
        if (val === v) b.classList.add('on');
        b.addEventListener('click', () => { setProp(c.key, v, true); });
        seg.appendChild(b);
      }
      g.appendChild(seg);
    } else if (c.kind === 'toggle') {
      const b = document.createElement('button');
      b.className = `icon-btn${val ? ' active' : ''}`;
      b.dataset.tip = c.tip;
      b.innerHTML = icon(c.icon);
      b.addEventListener('click', () => setProp(c.key, !val, true));
      g.appendChild(b);
    }
    bar.appendChild(g);
  }

  if (t.isObj) {
    const acts = document.createElement('div');
    acts.className = 'pgroup sel-actions';
    acts.innerHTML = `
      <button class="icon-btn" data-a="dup" data-tip="Duplicate (Ctrl+D)">${icon('dup')}</button>
      <button class="icon-btn" data-a="front" data-tip="Bring to front (])">${icon('front')}</button>
      <button class="icon-btn" data-a="back" data-tip="Send to back ([)">${icon('back')}</button>
      <button class="icon-btn" data-a="del" data-tip="Delete (Del)">${icon('trash')}</button>`;
    acts.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'dup') duplicateSel();
      if (a === 'front') reorder(1);
      if (a === 'back') reorder(-1);
      if (a === 'del') deleteSel();
    });
    bar.appendChild(acts);
  }
}

function setProp(key, value, final) {
  const t = currentTarget();
  if (!t) return;
  t.props[key] = value;
  if (t.isObj) {
    toolProps[t.type] = { ...toolProps[t.type], [key]: value };
    t.props._fx = null;
    if (editingText && editingText.id === t.props.id) styleTextEditor();
  }
  if (final) {
    if (t.isObj) commit();
    saveToolProps();
    buildPropbar();
  }
  requestRender();
}

let savePropsTimer = 0;
function saveToolProps() {
  clearTimeout(savePropsTimer);
  savePropsTimer = setTimeout(() => chrome.storage.local.set({ editorToolProps: toolProps }), 400);
}

function select(id) {
  selId = id;
  buildPropbar();
  renderLayers();
  requestRender();
}

function deleteSel() {
  if (!selId) return;
  doc.objects = doc.objects.filter((o) => o.id !== selId);
  selId = null;
  commit(); buildPropbar(); requestRender();
}

function duplicateSel() {
  const s = selId && getObj(selId);
  if (!s) return;
  const c = clone(s);
  c.id = uid();
  translate(c, 16 * U, 16 * U);
  if (c.type === 'step') c.n = nextStep();
  doc.objects.push(c);
  selId = c.id;
  commit(); buildPropbar(); requestRender();
}

function reorder(dir) {
  const i = doc.objects.findIndex((o) => o.id === selId);
  if (i < 0) return;
  const [o] = doc.objects.splice(i, 1);
  if (dir > 0) doc.objects.push(o); else doc.objects.unshift(o);
  commit(); requestRender();
}

function nextStep() {
  return doc.objects.filter((o) => o.type === 'step').reduce((m, o) => Math.max(m, o.n), 0) + 1;
}

// ------------------------------------------------------------------ text editing
function startText(o, isNew) {
  editingText = o;
  editingText._isNew = isNew;
  o._editing = true;
  textEditor.hidden = false;
  textEditor.value = o.text || '';
  styleTextEditor();
  positionTextEditor();
  setTimeout(() => { textEditor.focus(); textEditor.select(); }, 0);
  requestRender();
}

function styleTextEditor() {
  const o = editingText;
  if (!o) return;
  const fs = o.fontSize * U * cam.zoom;
  Object.assign(textEditor.style, {
    font: `${o.bold ? 700 : 500} ${fs}px "Segoe UI Variable Text","Segoe UI",Inter,Tahoma,system-ui,sans-serif`,
    color: o.bg === 'solid' ? (isLight(o.color) ? '#111' : '#fff') : o.color,
    background: o.bg === 'solid' ? o.color : 'rgba(124,58,237,.06)',
    padding: o.bg === 'solid' ? `${o.fontSize * U * 0.35 * cam.zoom}px` : '0'
  });
  autosizeText();
}

function positionTextEditor() {
  if (!editingText) return;
  textEditor.style.left = `${editingText.x * cam.zoom + cam.ox}px`;
  textEditor.style.top = `${editingText.y * cam.zoom + cam.oy}px`;
  styleTextEditorSizeOnly();
}
function styleTextEditorSizeOnly() { autosizeText(); }

function autosizeText() {
  textEditor.style.width = '10px';
  textEditor.style.height = '10px';
  textEditor.style.width = `${textEditor.scrollWidth + 12}px`;
  textEditor.style.height = `${textEditor.scrollHeight + 2}px`;
}

function commitText() {
  const o = editingText;
  if (!o) return;
  editingText = null;
  o._editing = false;
  o.text = textEditor.value.replace(/\s+$/, '');
  textEditor.hidden = true;
  textEditor.blur();
  if (!o.text) {
    doc.objects = doc.objects.filter((x) => x !== o);
    if (selId === o.id) selId = null;
    if (!o._isNew) commit();
  } else {
    selId = o.id;
    commit();
  }
  buildPropbar();
  renderLayers();
  requestRender();
}

textEditor.addEventListener('input', autosizeText);
textEditor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); commitText(); }
});
textEditor.addEventListener('blur', () => { if (editingText) commitText(); });

// ------------------------------------------------------------------ pointer interaction
view.addEventListener('pointerdown', (e) => {
  if (!doc.base) return;
  if (editingText) { commitText(); if (tool === 'text') return; }
  view.setPointerCapture(e.pointerId);
  const p = toImg(e);

  if (e.button === 1 || spaceDown || tool === 'hand') {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: cam.ox, oy: cam.oy };
    updateCursor(); return;
  }
  if (e.button !== 0) return;

  if (tool === 'crop') {
    const c = crop;
    const r = 8 / cam.zoom;
    const h = cropHandles(c).find((hd) => Math.abs(hd.x - p.x) <= r && Math.abs(hd.y - p.y) <= r);
    if (h) drag = { kind: 'crop-handle', id: h.id, p0: p, orig: { ...c } };
    else if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h) drag = { kind: 'crop-move', p0: p, orig: { ...c } };
    else { crop = { x: p.x, y: p.y, w: 0, h: 0 }; drag = { kind: 'crop-new', p0: p }; }
    return;
  }

  if (tool === 'eyedropper') { pickColor(p); return; }

  if (tool === 'select') {
    const s = selId && getObj(selId);
    const h = s && handleAt(s, p);
    if (h) { drag = { kind: 'handle', id: h.id, p0: p, orig: clone(s), obj: s }; return; }
    const o = topHit(p);
    if (o) {
      if (selId !== o.id) select(o.id);
      drag = { kind: 'move', p0: p, obj: o, last: p, moved: false };
      return;
    }
    if (selId) select(null);
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: cam.ox, oy: cam.oy };
    updateCursor(p);
    return;
  }

  // Clicking an existing selected object's handle with a drawing tool still edits it
  const s = selId && getObj(selId);
  const h = s && handleAt(s, p);
  if (h) { drag = { kind: 'handle', id: h.id, p0: p, orig: clone(s), obj: s }; return; }

  const props = { ...toolProps[tool] };
  if (tool === 'text') {
    const existing = topHit(p);
    if (existing && existing.type === 'text') { startText(existing, false); return; }
    const o = { id: uid(), type: 'text', x: p.x, y: p.y - (props.fontSize * U * 0.6), text: '', ...props };
    doc.objects.push(o);
    startText(o, true);
    return;
  }
  if (tool === 'step') {
    const o = { id: uid(), type: 'step', x: p.x, y: p.y, n: nextStep(), ...props };
    doc.objects.push(o);
    selId = o.id;
    drag = { kind: 'move', p0: p, obj: o, last: p, moved: true, created: true };
    buildPropbar(); requestRender();
    return;
  }
  let o;
  if (BOX_TYPES.has(tool)) o = { id: uid(), type: tool, x: p.x, y: p.y, w: 0, h: 0, ...props };
  else if (LINE_TYPES.has(tool)) o = { id: uid(), type: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...props };
  else if (PATH_TYPES.has(tool)) o = { id: uid(), type: tool, points: [[p.x, p.y]], ...props };
  if (!o) return;
  doc.objects.push(o);
  selId = null;
  drag = { kind: 'create', obj: o, p0: p };
  requestRender();
});

view.addEventListener('pointermove', (e) => {
  if (!doc.base) return;
  const p = toImg(e);
  $('#hint').textContent = `${Math.round(p.x)}, ${Math.round(p.y)} px`;
  if (!drag) {
    if (tool === 'select') {
      const o = topHit(p);
      const id = o ? o.id : null;
      if (id !== hoverId) { hoverId = id; requestRender(); }
    }
    updateCursor(p);
    return;
  }
  const d = drag;
  if (d.kind === 'pan') {
    cam.ox = d.ox + e.clientX - d.sx; cam.oy = d.oy + e.clientY - d.sy;
    positionTextEditor();
    requestRender(); return;
  }
  if (d.kind === 'crop-new' || d.kind === 'crop-move' || d.kind === 'crop-handle') { updateCrop(d, p, e.shiftKey); requestRender(); return; }
  if (d.kind === 'move') {
    translate(d.obj, p.x - d.last.x, p.y - d.last.y);
    d.last = p; d.moved = true;
    d.obj._fx = null;
    requestRender(); return;
  }
  if (d.kind === 'handle') { resizeWithHandle(d, p, e.shiftKey); requestRender(); return; }
  if (d.kind === 'create') {
    const o = d.obj;
    if (BOX_TYPES.has(o.type)) {
      let w = p.x - d.p0.x, h = p.y - d.p0.y;
      if (e.shiftKey || o.type === 'magnify') { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      if (e.altKey) { o.x = d.p0.x - w; o.y = d.p0.y - h; o.w = w * 2; o.h = h * 2; } else { o.x = d.p0.x; o.y = d.p0.y; o.w = w; o.h = h; }
      o._fx = null;
    } else if (LINE_TYPES.has(o.type)) {
      let x = p.x, y = p.y;
      if (e.shiftKey) {
        const ang = Math.round(Math.atan2(y - o.y1, x - o.x1) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(x - o.x1, y - o.y1);
        x = o.x1 + Math.cos(ang) * len; y = o.y1 + Math.sin(ang) * len;
      }
      o.x2 = x; o.y2 = y;
    } else if (PATH_TYPES.has(o.type)) {
      const last = o.points[o.points.length - 1];
      if (e.shiftKey) { o.points = [o.points[0], [p.x, p.y]]; }
      else if (Math.hypot(p.x - last[0], p.y - last[1]) > 1.5 / cam.zoom) o.points.push([p.x, p.y]);
    }
    requestRender();
  }
});

function endDrag() {
  const d = drag;
  drag = null;
  if (!d) return;
  if (d.kind === 'create') {
    const o = d.obj;
    let tiny = false;
    if (BOX_TYPES.has(o.type)) { norm(o); tiny = o.w < 3 || o.h < 3; }
    else if (LINE_TYPES.has(o.type)) tiny = Math.hypot(o.x2 - o.x1, o.y2 - o.y1) < 3;
    if (tiny) doc.objects = doc.objects.filter((x) => x !== o);
    else { selId = o.id; commit(); }
    buildPropbar(); renderLayers();
  } else if (d.kind === 'move') {
    if (d.moved || d.created) commit();
    renderLayers();
  } else if (d.kind === 'handle') {
    if (BOX_TYPES.has(d.obj.type)) norm(d.obj);
    d.obj._fx = null;
    commit();
  } else if (d.kind.startsWith('crop')) {
    norm(crop);
  }
  updateCursor();
  requestRender();
}
view.addEventListener('pointerup', endDrag);
view.addEventListener('pointercancel', endDrag);
view.addEventListener('dblclick', (e) => {
  const o = topHit(toImg(e));
  if (o && o.type === 'text') startText(o, false);
});

function resizeWithHandle(d, p, shift) {
  const o = d.obj, orig = d.orig;
  const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
  if (LINE_TYPES.has(o.type)) {
    if (d.id === 'p1') { o.x1 = orig.x1 + dx; o.y1 = orig.y1 + dy; } else { o.x2 = orig.x2 + dx; o.y2 = orig.y2 + dy; }
    return;
  }
  if (o.type === 'text') {
    const b0 = (() => { const t = { ...orig }; return bbox(t); })();
    const f = clamp((b0.w + dx) / b0.w, 0.2, 10);
    o.fontSize = clamp(Math.round(orig.fontSize * f), 6, 400);
    return;
  }
  const b = { x: Math.min(orig.x, orig.x + orig.w), y: Math.min(orig.y, orig.y + orig.h), w: Math.abs(orig.w), h: Math.abs(orig.h) };
  let { x, y, w, h } = b;
  if (d.id.includes('e')) w += dx;
  if (d.id.includes('s')) h += dy;
  if (d.id.includes('w')) { x += dx; w -= dx; }
  if (d.id.includes('n')) { y += dy; h -= dy; }
  if ((shift || o.type === 'magnify') && d.id.length === 2) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; if (d.id.includes('w')) x = b.x + b.w - w; if (d.id.includes('n')) y = b.y + b.h - h; }
  Object.assign(o, { x, y, w, h });
  o._fx = null;
}

function updateCrop(d, p, shift) {
  const W = doc.base.width, H = doc.base.height;
  const ratioSel = $('#cropRatio').value;
  const ratio = ratioSel === 'free' ? (shift ? 1 : 0) : +ratioSel;
  if (d.kind === 'crop-new') {
    let w = p.x - d.p0.x, h = p.y - d.p0.y;
    if (ratio) h = Math.sign(h || 1) * Math.abs(w) / ratio;
    crop = { x: d.p0.x, y: d.p0.y, w, h };
  } else if (d.kind === 'crop-move') {
    const o = d.orig;
    crop = { ...o, x: clamp(o.x + p.x - d.p0.x, 0, W - o.w), y: clamp(o.y + p.y - d.p0.y, 0, H - o.h) };
  } else {
    let { x, y, w, h } = d.orig;
    const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
    if (d.id.includes('e')) w += dx;
    if (d.id.includes('s')) h += dy;
    if (d.id.includes('w')) { x += dx; w -= dx; }
    if (d.id.includes('n')) { y += dy; h -= dy; }
    if (ratio) { if (d.id === 'n' || d.id === 's') w = h * ratio; else { const nh = w / ratio; if (d.id.includes('n')) y += h - nh; h = nh; } }
    crop = { x, y, w, h };
  }
  // keep inside image
  const c = crop;
  if (c.w >= 0) { c.x = clamp(c.x, 0, W); c.w = Math.min(c.w, W - c.x); } else { c.x = clamp(c.x, 0, W); c.w = Math.max(c.w, -c.x); }
  if (c.h >= 0) { c.y = clamp(c.y, 0, H); c.h = Math.min(c.h, H - c.y); } else { c.y = clamp(c.y, 0, H); c.h = Math.max(c.h, -c.y); }
}

function applyCrop() {
  if (!crop) return;
  norm(crop);
  const x = Math.round(crop.x), y = Math.round(crop.y), w = Math.round(crop.w), h = Math.round(crop.h);
  if (w < 2 || h < 2) { toast('Crop area is too small'); return; }
  const c = makeCanvas(w, h);
  c.getContext('2d').drawImage(doc.base, -x, -y);
  doc.base = c; baseVer++;
  transformObjects((px, py) => [px - x, py - y]);
  crop = null;
  $('#cropBar').hidden = true;
  commit();
  setTool('select');
  fit();
  updateInfo();
}

function pickColor(p) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= doc.base.width || y >= doc.base.height) return;
  const d = doc.base.getContext('2d', { willReadFrequently: true }).getImageData(x, y, 1, 1).data;
  const hex = toHex(d[0], d[1], d[2]);
  for (const k of Object.keys(toolProps)) if ('color' in toolProps[k] && !['marker', 'highlight', 'redact'].includes(k)) toolProps[k].color = hex;
  saveToolProps();
  navigator.clipboard.writeText(hex).catch(() => {});
  toast(`<span style="width:16px;height:16px;border-radius:4px;background:${hex};display:inline-block;border:1px solid rgba(255,255,255,.4)"></span> ${hex.toUpperCase()} &nbsp;·&nbsp; rgb(${d[0]}, ${d[1]}, ${d[2]}) — copied`);
}

// wheel: scroll to pan, ctrl+wheel to zoom
stage.addEventListener('wheel', (e) => {
  if (!doc.base) return;
  e.preventDefault();
  const r = view.getBoundingClientRect();
  if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
  else {
    const k = e.deltaMode === 1 ? 32 : 1;
    if (e.shiftKey && !e.deltaX) cam.ox -= e.deltaY * k; else { cam.ox -= e.deltaX * k; cam.oy -= e.deltaY * k; }
    positionTextEditor();
    requestRender();
  }
}, { passive: false });

new ResizeObserver(() => requestRender()).observe(stage);

// ------------------------------------------------------------------ keyboard
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    if (e.key === 'Escape') document.activeElement.blur();
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.key === ' ' && !spaceDown) { spaceDown = true; updateCursor(); e.preventDefault(); return; }
  if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && k === 'y') { e.preventDefault(); redo(); return; }
  if (ctrl && k === 's') { e.preventDefault(); exportAs(e.shiftKey ? 'menu' : lastFormat); return; }
  if (ctrl && k === 'c' && (e.shiftKey || !selId)) { e.preventDefault(); copyImage(); return; }
  if (ctrl && k === 'd') { e.preventDefault(); duplicateSel(); return; }
  if (ctrl && (k === '0')) { e.preventDefault(); fit('fit'); return; }
  if (ctrl && (k === '1')) { e.preventDefault(); fit('actual'); return; }
  if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); zoomAt(1.25); return; }
  if (ctrl && k === '-') { e.preventDefault(); zoomAt(0.8); return; }
  if (ctrl) return;
  if (e.key === 'Escape') {
    if (crop) { setTool('select'); return; }
    if (selId) { select(null); return; }
    if (tool !== 'select') setTool('select');
    return;
  }
  if (e.key === 'Enter' && crop) { applyCrop(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selId) { e.preventDefault(); deleteSel(); return; }
  if (e.key.startsWith('Arrow') && selId) {
    e.preventDefault();
    const s = getObj(selId), st = e.shiftKey ? 10 : 1;
    const [dx, dy] = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    translate(s, dx, dy); s._fx = null;
    clearTimeout(nudgeTimer); nudgeTimer = setTimeout(commit, 400);
    requestRender(); return;
  }
  if (e.key === '+' || e.key === '=') { zoomAt(1.25); return; }
  if (e.key === '-') { zoomAt(0.8); return; }
  if (e.key === ']' && selId) { reorder(1); return; }
  if (e.key === '[' && selId) { reorder(-1); return; }
  const t = TOOLS.find((x) => x !== '|' && x.key.toLowerCase() === k);
  if (t && doc.base) setTool(t.id);
});
let nudgeTimer = 0;
document.addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; updateCursor(); } });

// ------------------------------------------------------------------ export
let lastFormat = 'png';

function renderFinal() {
  const g = frameGeom();
  const c = makeCanvas(g.w, g.h);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(-g.x0, -g.y0);
  const prevRS = RS; RS = 1;
  drawScene(ctx, true, null);
  RS = prevRS;
  return c;
}

function flatten(c) {
  const out = makeCanvas(c.width, c.height);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(c, 0, 0);
  return out;
}

const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));

async function download(blob, ext) {
  const url = URL.createObjectURL(blob);
  const filename = buildFilename(settings.filenameTemplate, { url: doc.meta.url, title: doc.meta.title, ext, date: new Date(doc.meta.createdAt) });
  try {
    await chrome.downloads.download({ url, filename, saveAs: settings.askWhereToSave });
    toast(`${icon('check')} Saved <b>${filename}</b> · ${formatBytes(blob.size)}`);
  } catch (e) {
    // fall back to a plain link download
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function exportAs(fmt) {
  if (!doc.base) return;
  if (editingText) commitText();
  if (fmt === 'menu') { $('#saveMenu').hidden = false; return; }
  const busy = toastBusy('Preparing export…');
  try {
    const c = renderFinal();
    if (fmt === 'png') await download(await toBlob(c, 'image/png'), 'png');
    else if (fmt === 'jpg') await download(await toBlob(flatten(c), 'image/jpeg', settings.jpgQuality / 100), 'jpg');
    else if (fmt === 'webp') await download(await toBlob(c, 'image/webp', settings.jpgQuality / 100), 'webp');
    else if (fmt.startsWith('pdf')) {
      const paper = fmt.split('-')[1] || 'single';
      const blob = await canvasToPdf(c, { paper, quality: settings.pdfQuality, pixelRatio: U, title: doc.meta.title || 'Screenshot' });
      await download(blob, 'pdf');
    }
    lastFormat = fmt; updateSaveLabel(); chrome.storage.local.set({ editorLastFormat: fmt });
    updateHistoryThumb(c);
  } catch (e) {
    console.error(e);
    toast(`Export failed: ${e.message || e}`, 4000);
  } finally { busy(); }
}

function toastBusy(text) {
  const t = setTimeout(() => toast(text, 60000), 250);
  return () => { clearTimeout(t); };
}

function updateSaveLabel() {
  const labels = { png: 'Save PNG', jpg: 'Save JPG', webp: 'Save WebP', 'pdf-single': 'Save PDF', 'pdf-a4': 'Save PDF · A4', 'pdf-letter': 'Save PDF · Letter' };
  $('#saveLabel').textContent = labels[lastFormat] || 'Save';
}

async function copyImage() {
  if (!doc.base) return;
  if (editingText) commitText();
  try {
    const blob = await toBlob(renderFinal(), 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast(`${icon('check')} Image copied to clipboard`);
  } catch (e) {
    toast(`Could not copy: ${e.message || e}`, 3500);
  }
}

async function printImage() {
  const c = renderFinal();
  const blob = await toBlob(c, 'image/png');
  const url = URL.createObjectURL(blob);
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(f);
  f.contentDocument.write(`<!doctype html><title>${(doc.meta.title || 'Screenshot').replace(/</g, '&lt;')}</title><style>@page{margin:10mm}body{margin:0}img{width:100%;display:block}</style><img src="${url}">`);
  f.contentDocument.close();
  const img = f.contentDocument.querySelector('img');
  img.onload = () => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 2000); };
}

async function updateHistoryThumb(c) {
  if (!doc.meta.id) return;
  try {
    const rec = await getCapture(doc.meta.id);
    if (!rec) return;
    rec.thumb = await makeThumb(await createImageBitmap(c));
    rec.edited = true;
    await putCapture(rec);
  } catch { /* ignore */ }
}

// ------------------------------------------------------------------ side panel
function buildSidePanel() {
  const sw = $('#bgSwatches');
  BACKGROUNDS.forEach((b, i) => {
    const btn = document.createElement('button');
    btn.style.background = b.t ? 'repeating-conic-gradient(#999 0 25%, #ddd 0 50%) 50% / 12px 12px' : b.s || `linear-gradient(135deg, ${b.g[0]}, ${b.g[1]})`;
    btn.dataset.tip = b.t ? 'Transparent' : 'Background';
    btn.addEventListener('click', () => { doc.frame.bg = i; doc.frame.enabled = true; syncFramePanel(); commit(); fit(); });
    sw.appendChild(btn);
  });
  const bind = (id, key) => {
    const el = $(id);
    const out = el.parentElement.querySelector('output');
    el.addEventListener('input', () => { doc.frame[key] = +el.value; if (out) out.textContent = el.value; requestRender(); });
    el.addEventListener('change', () => { commit(); fit(); });
  };
  bind('#framePad', 'padding'); bind('#frameRadius', 'radius'); bind('#frameShadow', 'shadow');
  $('#frameAspect').addEventListener('change', (e) => { doc.frame.aspect = e.target.value; commit(); fit(); });
  $('#frameBrowser').addEventListener('change', (e) => { doc.frame.browser = e.target.value; commit(); fit(); });
  $('#frameOn').addEventListener('change', (e) => { doc.frame.enabled = e.target.checked; syncFramePanel(); commit(); fit(); });

  $('#rotLeft').addEventListener('click', () => rotate(-1));
  $('#rotRight').addEventListener('click', () => rotate(1));
  $('#flipH').addEventListener('click', flipH);
  $('#resizeBtn').addEventListener('click', () => {
    const row = $('#resizeRow'); row.hidden = !row.hidden;
    $('#resizeW').value = doc.base.width; $('#resizeH').value = doc.base.height;
  });
  const ratio = () => doc.base.height / doc.base.width;
  $('#resizeW').addEventListener('input', (e) => { $('#resizeH').value = Math.round(+e.target.value * ratio()); });
  $('#resizeH').addEventListener('input', (e) => { $('#resizeW').value = Math.round(+e.target.value / ratio()); });
  $('#resizeApply').addEventListener('click', () => resizeImage(+$('#resizeW').value));
  $('#clearAll').addEventListener('click', () => { if (!doc.objects.length) return; doc.objects = []; selId = null; commit(); buildPropbar(); requestRender(); });
}

function syncFramePanel() {
  const f = doc.frame;
  $('#frameOn').checked = f.enabled;
  $('#frameBody').classList.toggle('off', !f.enabled);
  for (const [id, key] of [['#framePad', 'padding'], ['#frameRadius', 'radius'], ['#frameShadow', 'shadow']]) {
    $(id).value = f[key];
    $(id).parentElement.querySelector('output').textContent = f[key];
  }
  $('#frameAspect').value = f.aspect;
  $('#frameBrowser').value = f.browser;
  [...$('#bgSwatches').children].forEach((b, i) => b.classList.toggle('on', i === f.bg));
}

function rotate(dir) {
  const W = doc.base.width, H = doc.base.height;
  const c = makeCanvas(H, W);
  const ctx = c.getContext('2d');
  ctx.translate(H / 2, W / 2); ctx.rotate((dir * Math.PI) / 2); ctx.drawImage(doc.base, -W / 2, -H / 2);
  doc.base = c; baseVer++;
  transformObjects((x, y) => (dir > 0 ? [H - y, x] : [y, W - x]));
  commit(); fit(); updateInfo();
}

function flipH() {
  const W = doc.base.width, H = doc.base.height;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(doc.base, 0, 0);
  doc.base = c; baseVer++;
  transformObjects((x, y) => [W - x, y]);
  commit(); requestRender();
}

function resizeImage(nw) {
  if (!nw || nw < 8 || nw > 30000) { toast('Enter a width between 8 and 30000 px'); return; }
  const f = nw / doc.base.width;
  const nh = Math.round(doc.base.height * f);
  if (nh > 32000) { toast('Resulting height is too large'); return; }
  // step down in halves for crisp downscaling
  let src = doc.base;
  while (src.width / 2 > nw) {
    const half = makeCanvas(src.width / 2, src.height / 2);
    const hc = half.getContext('2d'); hc.imageSmoothingQuality = 'high'; hc.drawImage(src, 0, 0, half.width, half.height);
    src = half;
  }
  const c = makeCanvas(nw, nh);
  const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(src, 0, 0, nw, nh);
  doc.base = c; baseVer++;
  transformObjects((x, y) => [x * f, y * f], f);
  $('#resizeRow').hidden = true;
  commit(); fit(); updateInfo();
}

const TYPE_LABEL = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', pen: 'Pen', marker: 'Highlighter', highlight: 'Highlight', text: 'Text', step: 'Step', blur: 'Blur', pixelate: 'Pixelate', redact: 'Redact', spotlight: 'Spotlight', magnify: 'Magnifier', measure: 'Measure' };
function renderLayers() {
  const ul = $('#layers');
  if ($('#side').hidden) return;
  ul.innerHTML = '';
  $('#layerCount').textContent = doc.objects.length ? `${doc.objects.length}` : '';
  [...doc.objects].reverse().forEach((o) => {
    const li = document.createElement('li');
    if (o.id === selId) li.classList.add('on');
    const color = o.color || (o.type === 'blur' || o.type === 'pixelate' ? '#8e8e93' : '#111');
    const label = o.type === 'text' ? `“${(o.text || '').slice(0, 22)}”` : o.type === 'step' ? `Step ${o.n}` : TYPE_LABEL[o.type];
    li.innerHTML = `<span class="dot" style="background:${color}"></span><span>${label.replace(/</g, '&lt;')}</span><button class="del" title="Delete">${icon('trash')}</button>`;
    li.addEventListener('click', (e) => {
      if (e.target.closest('.del')) { selId = o.id; deleteSel(); renderLayers(); return; }
      setTool('select'); select(o.id);
    });
    ul.appendChild(li);
  });
  if (!doc.objects.length) ul.innerHTML = '<li class="muted" style="cursor:default">No annotations yet</li>';
}

function updateInfo() {
  const m = doc.meta;
  const rows = [];
  if (m.url) rows.push(['Page', `<a href="${m.url.replace(/"/g, '&quot;')}" target="_blank" rel="noopener">${m.url.replace(/</g, '&lt;')}</a>`]);
  if (doc.base) rows.push(['Size', `${doc.base.width} × ${doc.base.height} px`]);
  rows.push(['Scale', `${(Math.round(U * 100) / 100)}× (${Math.round(doc.base ? doc.base.width / U : 0)} CSS px wide)`]);
  rows.push(['Captured', new Date(m.createdAt).toLocaleString()]);
  if (m.size) rows.push(['Original', formatBytes(m.size)]);
  if (m.note) rows.push(['Note', m.note]);
  $('#infoList').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('#docTitle').textContent = m.title || 'Screenshot';
  $('#docSub').textContent = doc.base ? `${doc.base.width} × ${doc.base.height}px${m.url ? ` · ${safeHost(m.url)}` : ''}` : '';
  document.title = `${m.title ? `${m.title} — ` : ''}Nifa Capture Editor`;
}
const safeHost = (u) => { try { return new URL(u).host; } catch { return ''; } };

function updateChrome() {
  $('#undoBtn').disabled = hist.index <= 0;
  $('#redoBtn').disabled = hist.index >= hist.stack.length - 1;
  renderLayers();
}

// ------------------------------------------------------------------ loading
async function loadImageSource(src, meta = {}) {
  const bmp = src instanceof ImageBitmap ? src : await createImageBitmap(src);
  const c = makeCanvas(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  doc.base = c; baseVer++;
  doc.objects = [];
  Object.assign(doc.meta, meta);
  U = meta.dpr && meta.dpr > 0.2 ? meta.dpr : 1;
  doc.frame.enabled = !!settings.beautifyDefault;
  hist.stack = []; hist.index = -1;
  commit();
  $('#empty').hidden = true;
  syncFramePanel();
  updateInfo();
  setTool('select');
  fit();
}

async function loadFromDb(id) {
  const rec = await getCapture(id);
  if (!rec || !rec.blob) { showEmpty('Capture not found', 'It may have been removed from your library.'); return false; }
  if (rec.type === 'video') { location.href = chrome.runtime.getURL(`src/recorder/recorder.html?view=${encodeURIComponent(id)}`); return false; }
  await loadImageSource(rec.blob, { url: rec.url, title: rec.title, createdAt: rec.createdAt, note: rec.note, id, size: rec.blob.size, dpr: rec.dpr, mode: rec.mode });
  if (rec.note) toast(rec.note, 4500);
  return true;
}

async function storeNew(blob, meta) {
  try {
    const bmp = await createImageBitmap(blob);
    const id = await putCapture({ type: 'image', temp: !settings.keepHistory, blob, width: bmp.width, height: bmp.height, thumb: await makeThumb(bmp), createdAt: Date.now(), ...meta });
    doc.meta.id = id;
    window.history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
  } catch { /* ignore */ }
}

function showEmpty(title, text, actions = true) {
  $('#empty').hidden = false;
  $('#emptyTitle').textContent = title;
  $('#emptyText').textContent = text;
  const a = $('#emptyActions');
  a.innerHTML = '';
  if (!actions) return;
  const delaySel = document.createElement('select');
  delaySel.innerHTML = '<option value="0">No delay</option><option value="3">3 s delay</option><option value="5">5 s delay</option><option value="10">10 s delay</option>';
  delaySel.dataset.tip = 'Time to switch to the window you want before the shot';
  const desk = document.createElement('button');
  desk.className = 'btn primary';
  desk.innerHTML = `${icon('monitor')} Capture screen / window`;
  desk.addEventListener('click', () => captureDesktop(+delaySel.value));
  const open = document.createElement('button');
  open.className = 'btn ghost';
  open.innerHTML = `${icon('image')} Open image…`;
  const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
  open.addEventListener('click', () => file.click());
  file.addEventListener('change', () => file.files[0] && openFile(file.files[0]));
  a.append(desk, delaySel, open, file);
}

async function openFile(f) {
  await loadImageSource(f, { title: f.name.replace(/\.[^.]+$/, ''), createdAt: Date.now(), size: f.size, dpr: 1 });
  storeNew(f, { title: doc.meta.title, mode: 'file', dpr: 1 });
}

async function captureDesktop(delay = 0) {
  try {
    const { streamId } = await chrome.runtime.sendMessage({ type: 'nc:choose-desktop', sources: ['screen', 'window'] });
    if (!streamId) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: streamId, maxWidth: 7680, maxHeight: 4320, maxFrameRate: 30 } }
    });
    if (delay) {
      toast(`Capturing in ${delay}s — switch to what you want to capture`, delay * 1000);
      await new Promise((r) => setTimeout(r, delay * 1000));
    }
    const video = document.createElement('video');
    video.srcObject = stream; video.muted = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 350));
    const c = makeCanvas(video.videoWidth, video.videoHeight);
    c.getContext('2d').drawImage(video, 0, 0);
    stream.getTracks().forEach((t) => t.stop());
    const tab = await chrome.tabs.getCurrent();
    if (tab) { chrome.tabs.update(tab.id, { active: true }); chrome.windows.update(tab.windowId, { focused: true }); }
    const blob = await toBlob(c, 'image/png');
    await loadImageSource(c, { title: 'Screen capture', createdAt: Date.now(), size: blob.size, dpr: 1, mode: 'desktop' });
    storeNew(blob, { title: 'Screen capture', mode: 'desktop', dpr: 1 });
  } catch (e) {
    console.error(e);
    toast(`Screen capture failed: ${e.message || e}`, 4000);
  }
}

// paste & drop
document.addEventListener('paste', (e) => {
  if (editingText) return;
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) { e.preventDefault(); openFile(item.getAsFile()); }
});
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drop'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
stage.addEventListener('drop', (e) => {
  e.preventDefault(); stage.classList.remove('drop');
  const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
  if (f) openFile(f);
});

// ------------------------------------------------------------------ top bar wiring
function wireTopbar() {
  $('#undoBtn').innerHTML = icon('undo'); $('#redoBtn').innerHTML = icon('redo');
  $('#zoomInBtn').innerHTML = icon('zoomin'); $('#zoomOutBtn').innerHTML = icon('zoomout');
  $('#actualBtn').innerHTML = icon('actual');
  $('#panelBtn').innerHTML = `${icon('panel')}<span>Canvas</span>`;
  $('#undoBtn').addEventListener('click', undo);
  $('#redoBtn').addEventListener('click', redo);
  $('#zoomInBtn').addEventListener('click', () => zoomAt(1.25));
  $('#zoomOutBtn').addEventListener('click', () => zoomAt(0.8));
  $('#zoomLabel').addEventListener('click', () => fit('fit'));
  $('#actualBtn').addEventListener('click', () => fit('actual'));
  $('#panelBtn').addEventListener('click', () => {
    const side = $('#side');
    side.hidden = !side.hidden;
    $('#panelBtn').classList.toggle('active', !side.hidden);
    chrome.storage.local.set({ editorPanel: !side.hidden });
    renderLayers();
    setTimeout(requestRender, 0);
  });
  $('#copyBtn').addEventListener('click', copyImage);
  $('#printBtn').addEventListener('click', printImage);
  $('#saveBtn').addEventListener('click', () => exportAs(lastFormat));
  $('#saveMenuBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#saveMenu').hidden = !$('#saveMenu').hidden; });
  $('#saveMenu').addEventListener('click', (e) => {
    const f = e.target.closest('[data-fmt]')?.dataset.fmt;
    if (!f) return;
    $('#saveMenu').hidden = true;
    exportAs(f);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.split')) $('#saveMenu').hidden = true; });
  $('#cropApply').addEventListener('click', applyCrop);
  $('#cropCancel').addEventListener('click', () => setTool('select'));
}

// ------------------------------------------------------------------ init
(async function init() {
  settings = await getSettings();
  applyTheme(settings.theme);
  const local = await chrome.storage.local.get(['editorToolProps', 'editorLastFormat', 'editorPanel']);
  const d = defaults();
  toolProps = {};
  for (const k of Object.keys(d)) toolProps[k] = { ...d[k], ...(local.editorToolProps?.[k] || {}) };
  lastFormat = local.editorLastFormat || (settings.imageFormat === 'jpg' ? 'jpg' : settings.imageFormat === 'webp' ? 'webp' : 'png');

  hydrateIcons();
  initTooltips($('#tip'));
  buildToolbar();
  wireTopbar();
  buildSidePanel();
  updateSaveLabel();
  if (local.editorPanel) { $('#side').hidden = false; $('#panelBtn').classList.add('active'); }
  setTool('select');

  const id = params.get('id');
  if (id) {
    const ok = await loadFromDb(id);
    if (ok && settings.autoCopy) setTimeout(copyImage, 300);
  } else if (params.get('desktop')) {
    showEmpty('Capture your screen', 'Pick the entire screen or any app window — including Chrome with its address bar.');
  } else {
    showEmpty('Open an image', 'Paste (Ctrl+V), drop an image file here, or capture your screen.');
  }
})();
