// Nifa Capture — service worker: capture orchestration, stitching, DevTools engine, routing.
import { getSettings, buildFilename } from './lib/settings.js';
import { putCapture, makeThumb, pruneCaptures, purgeTempCaptures } from './lib/db.js';

const CONTENT = 'src/content/capture.js';
const MAX_SIDE = 32000;                 // canvas side limit
const MAX_AREA = 260_000_000;           // canvas area limit (px)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ helpers
function isRestricted(url = '') {
  return /^(chrome|edge|brave|about|chrome-extension|devtools|view-source):/i.test(url) ||
    /^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i.test(url);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function ensureContent(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'nc:ping' });
    if (r?.ok) return true;
  } catch { /* not injected yet */ }
  await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT] });
  return true;
}

const tabMsg = (tabId, msg) => chrome.tabs.sendMessage(tabId, msg);

function notify(title, message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message }).catch(() => {});
}

async function toast(tabId, text, ms) {
  try { await tabMsg(tabId, { type: 'nc:toast', text, ms }); } catch { /* ignore */ }
}

let lastCaptureAt = 0;
async function captureVisible(windowId) {
  // Chrome allows ~2 captureVisibleTab calls per second.
  const wait = 560 - (Date.now() - lastCaptureAt);
  if (wait > 0) await sleep(wait);
  let dataUrl;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      break;
    } catch (e) {
      if (!/MAX_CAPTURE|quota|rate/i.test(String(e?.message)) || attempt === 3) throw e;
      await sleep(600);
    }
  }
  lastCaptureAt = Date.now();
  const blob = await (await fetch(dataUrl)).blob();
  return createImageBitmap(blob);
}

// ------------------------------------------------------------------ delivery
async function deliver(blob, meta) {
  const settings = await getSettings();
  const direct = settings.afterCapture === 'download';
  const bmp = await createImageBitmap(blob);
  const rec = {
    type: 'image', temp: !settings.keepHistory, blob, width: bmp.width, height: bmp.height,
    url: meta.url || '', title: meta.title || '', mode: meta.mode, dpr: meta.dpr || 1,
    thumb: await makeThumb(bmp), createdAt: Date.now(), note: meta.note || ''
  };
  bmp.close?.();
  // With the library off, the editor still needs a working copy; it is removed once the editor tab closes.
  const id = settings.keepHistory || !direct ? await putCapture(rec) : null;
  if (settings.keepHistory) pruneCaptures(settings.historyLimit).catch(() => {});

  if (direct) {
    const fmt = settings.imageFormat;
    let out = blob, ext = 'png';
    if (fmt !== 'png') {
      const b2 = await createImageBitmap(blob);
      const c = new OffscreenCanvas(b2.width, b2.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(b2, 0, 0);
      out = await c.convertToBlob({ type: fmt === 'jpg' ? 'image/jpeg' : 'image/webp', quality: settings.jpgQuality / 100 });
      ext = fmt;
    }
    const url = await blobToDataUrl(out);
    await chrome.downloads.download({ url, filename: buildFilename(settings.filenameTemplate, { url: meta.url, title: meta.title, ext }), saveAs: settings.askWhereToSave });
    if (meta.tabId) toast(meta.tabId, 'Screenshot saved ✓', 1800);
    return id;
  }
  const editorUrl = chrome.runtime.getURL(`src/editor/editor.html?id=${encodeURIComponent(id)}`);
  const opts = { url: editorUrl, active: true };
  if (meta.tab) { opts.index = meta.tab.index + 1; opts.windowId = meta.tab.windowId; opts.openerTabId = meta.tab.id; }
  await chrome.tabs.create(opts);
  return id;
}

async function blobToDataUrl(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}

// ------------------------------------------------------------------ capture modes
async function captureVisibleMode(tab, mode = 'visible') {
  let info = { dpr: 1 };
  const scriptable = !isRestricted(tab.url);
  if (scriptable) {
    try {
      const settings = await getSettings();
      await ensureContent(tab.id);
      await tabMsg(tab.id, { type: 'nc:hide-ui', hide: true, scrollbars: settings.hideScrollbars });
      info = await tabMsg(tab.id, { type: 'nc:page-info' });
      // let the compositor present the re-laid-out frame (scrollbar removal changes the viewport width)
      await new Promise((r) => setTimeout(r, 150));
    } catch { /* page refused scripting — capture as is */ }
  }
  try {
    const bmp = await captureVisible(tab.windowId);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    return deliver(blob, { url: tab.url, title: tab.title, tab, tabId: tab.id, mode, dpr: bmp.width / (info.vw || bmp.width) || info.dpr });
  } finally {
    if (scriptable) tabMsg(tab.id, { type: 'nc:hide-ui', hide: false }).catch(() => {});
  }
}

/** Scroll-and-stitch capture of the whole page (region = null) or of a document-space rectangle. */
async function stitchCapture(tab, settings, region, mode) {
  await ensureContent(tab.id);
  const plan = await tabMsg(tab.id, { type: 'nc:prepare', region, settings, engine: 'stitch' });
  if (!plan || plan.error) throw new Error(plan?.error || 'Could not prepare the page');
  try {
    const { area, target, positions } = plan;
    let canvas = null, ctx = null, k = 1, s = 1;
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      const at = plan.inPlace
        ? await tabMsg(tab.id, { type: 'nc:hide-ui', hide: true }).then(() => ({ x: p.x, y: p.y }))
        : await tabMsg(tab.id, { type: 'nc:scroll-to', ...p, index: i, count: positions.length, delay: settings.scrollDelay });
      const bmp = await captureVisible(tab.windowId);
      if (!canvas) {
        s = bmp.width / (at.vw || plan.viewport?.w || area.width + area.left) || plan.dpr;
        if (plan.inPlace) s = bmp.width / area.width;
        let W = Math.round(target.w * s), H = Math.round(target.h * s);
        k = Math.min(1, MAX_SIDE / W, MAX_SIDE / H, Math.sqrt(MAX_AREA / (W * H)));
        W = Math.max(1, Math.round(W * k)); H = Math.max(1, Math.round(H * k));
        canvas = new OffscreenCanvas(W, H);
        ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
      }
      // visible content rectangle (scroller space) ∩ target
      const vx0 = at.x, vy0 = at.y, vx1 = at.x + area.width, vy1 = at.y + area.height;
      const ix0 = Math.max(vx0, target.x), iy0 = Math.max(vy0, target.y);
      const ix1 = Math.min(vx1, target.x + target.w), iy1 = Math.min(vy1, target.y + target.h);
      if (ix1 > ix0 && iy1 > iy0) {
        const sxp = (area.left + ix0 - at.x) * s, syp = (area.top + iy0 - at.y) * s;
        const sw = (ix1 - ix0) * s, sh = (iy1 - iy0) * s;
        ctx.drawImage(bmp, sxp, syp, sw, sh, (ix0 - target.x) * s * k, (iy0 - target.y) * s * k, sw * k, sh * k);
      }
      bmp.close?.();
      chrome.action.setBadgeText({ text: positions.length > 1 ? `${Math.round(((i + 1) / positions.length) * 100)}%` : '' });
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const note = k < 1 ? `Page was very long — scaled to ${Math.round(k * 100)}% to fit image limits.` : '';
    return { blob, dpr: s * k, note };
  } finally {
    chrome.action.setBadgeText({ text: '' });
    await tabMsg(tab.id, { type: 'nc:restore' }).catch(() => {});
  }
}

/** Pixel-perfect capture through the DevTools protocol (supports 2x/3x and responsive widths). */
async function devtoolsCapture(tab, settings, region) {
  const target = { tabId: tab.id };
  await ensureContent(tab.id);
  const info = await tabMsg(tab.id, { type: 'nc:page-info' });
  await chrome.debugger.attach(target, '1.3');
  let overridden = false;
  const cmd = (m, p = {}) => chrome.debugger.sendCommand(target, m, p);
  try {
    await cmd('Page.enable');
    const scale = settings.scaleFactor || info.dpr;
    const width = settings.emulateWidth || info.vw;
    if (settings.scaleFactor || settings.emulateWidth) {
      await cmd('Emulation.setDeviceMetricsOverride', { width, height: info.vh, deviceScaleFactor: scale, mobile: width < 700 });
      overridden = true;
      await sleep(700);
    }
    const plan = await tabMsg(tab.id, { type: 'nc:prepare', region, settings, engine: 'devtools' });
    if (plan && plan.isDoc === false) throw new Error('inner-scroll');
    await tabMsg(tab.id, { type: 'nc:hide-ui', hide: true }).catch(() => {});
    const m = await cmd('Page.getLayoutMetrics');
    const cs = m.cssContentSize || m.contentSize;
    const clip = region
      ? { x: region.x, y: region.y, width: region.w, height: region.h }
      : { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.min(Math.ceil(cs.height), settings.maxPageHeight || 30000) };
    let k = Math.min(1, MAX_SIDE / (clip.width * scale), MAX_SIDE / (clip.height * scale));
    const { data } = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true, clip: { ...clip, scale: k } });
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    return { blob, dpr: scale * k, note: k < 1 ? `Page was very long — scaled to ${Math.round(k * 100)}% to fit image limits.` : '' };
  } finally {
    if (overridden) await cmd('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await chrome.debugger.detach(target).catch(() => {});
    await tabMsg(tab.id, { type: 'nc:restore' }).catch(() => {});
  }
}

async function captureRegionOrFull(tab, region, mode) {
  const settings = await getSettings();
  let result;
  if (settings.captureEngine === 'devtools') {
    try { result = await devtoolsCapture(tab, settings, region); }
    catch (e) {
      console.warn('DevTools engine failed, falling back to stitching:', e);
      result = await stitchCapture(tab, settings, region, mode);
    }
  } else {
    result = await stitchCapture(tab, settings, region, mode);
  }
  return deliver(result.blob, { url: tab.url, title: tab.title, tab, tabId: tab.id, mode, dpr: result.dpr, note: result.note });
}

// ------------------------------------------------------------------ entry points
const busy = new Set();

async function startCapture(mode, tab, extra = {}) {
  tab = tab || await activeTab();
  if (!tab) return;
  if (busy.has(tab.id)) return;
  const restricted = isRestricted(tab.url);
  try {
    busy.add(tab.id);
    if (restricted && mode !== 'visible' && mode !== 'desktop') {
      notify('Nifa Capture', 'Chrome does not allow extensions to script this page. Capturing the visible area instead.');
      mode = 'visible';
    }
    switch (mode) {
      case 'visible':
        await captureVisibleMode(tab);
        break;
      case 'delayed': {
        const settings = await getSettings();
        const secs = extra.seconds || settings.delaySeconds || 3;
        if (!restricted) { await ensureContent(tab.id); await tabMsg(tab.id, { type: 'nc:countdown', seconds: secs }); } else await sleep(secs * 1000);
        await captureVisibleMode(tab, 'delayed');
        break;
      }
      case 'full':
        await captureRegionOrFull(tab, null, 'full');
        break;
      case 'area':
        await ensureContent(tab.id);
        await tabMsg(tab.id, { type: 'nc:select-area' });
        break;
      case 'element':
        await ensureContent(tab.id);
        await tabMsg(tab.id, { type: 'nc:pick-element' });
        break;
      case 'desktop':
        await chrome.tabs.create({ url: chrome.runtime.getURL('src/editor/editor.html?desktop=1'), index: tab.index + 1, windowId: tab.windowId });
        break;
    }
  } catch (e) {
    console.error(e);
    notify('Capture failed', String(e?.message || e));
  } finally {
    busy.delete(tab.id);
  }
}

async function onRegionChosen(tab, msg) {
  const res = msg.result;
  if (!res) return;
  try {
    busy.add(tab.id);
    if (res.action === 'visible') await captureVisibleMode(tab);
    else if (res.action === 'full') await captureRegionOrFull(tab, null, 'full');
    else {
      const r = res.rect;
      const region = { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) };
      await captureRegionOrFull(tab, region, msg.mode);
    }
  } catch (e) {
    console.error(e);
    notify('Capture failed', String(e?.message || e));
  } finally {
    busy.delete(tab.id);
  }
}

async function toggleFreeze(tab, seconds = 0) {
  tab = tab || await activeTab();
  if (!tab || isRestricted(tab.url)) { notify('Nifa Capture', 'Hover freezing is not available on this page.'); return null; }
  await ensureContent(tab.id);
  return tabMsg(tab.id, { type: 'nc:freeze', seconds });
}

// ------------------------------------------------------------------ recording
async function getRecState() {
  const { recState } = await chrome.storage.session.get('recState');
  if (recState?.recorderTabId) {
    try { await chrome.tabs.get(recState.recorderTabId); return recState; } catch { await chrome.storage.session.remove('recState'); }
  }
  return null;
}

async function openRecorder(tab) {
  tab = tab || await activeTab();
  const state = await getRecState();
  if (state) {
    if (state.recording) { chrome.runtime.sendMessage({ type: 'rec:command', command: 'stop' }).catch(() => {}); return; }
    await chrome.tabs.update(state.recorderTabId, { active: true });
    return;
  }
  const target = tab && !isRestricted(tab.url) ? tab.id : '';
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`src/recorder/recorder.html?target=${target}`),
    index: tab ? tab.index + 1 : undefined, windowId: tab?.windowId, active: true
  });
}

// ------------------------------------------------------------------ working copies (library switched off)
async function cleanTemp(closedTabId) {
  const pages = chrome.runtime.getURL('src/');
  const ids = new Set();
  for (const t of await chrome.tabs.query({})) {
    const url = t.pendingUrl || t.url || '';
    if (t.id === closedTabId || !url.startsWith(pages)) continue;
    const id = new URL(url).searchParams.get('id');
    if (id) ids.add(id);
  }
  if (await purgeTempCaptures(ids)) setTimeout(() => cleanTemp().catch(() => {}), 16000);
}
chrome.tabs.onRemoved.addListener((tabId) => { cleanTemp(tabId).catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { cleanTemp().catch(() => {}); });

// ------------------------------------------------------------------ messages
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg?.type) {
    case 'capture':
      (async () => {
        const tab = msg.tabId ? await chrome.tabs.get(msg.tabId) : await activeTab();
        await startCapture(msg.mode, tab, msg);
      })();
      sendResponse({ ok: true });
      return false;
    case 'freeze':
      (async () => sendResponse(await toggleFreeze(msg.tabId ? await chrome.tabs.get(msg.tabId) : null, msg.seconds).catch((e) => ({ error: String(e) }))))();
      return true;
    case 'record':
      (async () => { await openRecorder(msg.tabId ? await chrome.tabs.get(msg.tabId) : null); sendResponse({ ok: true }); })();
      return true;
    case 'nc:region-chosen':
      if (sender.tab) onRegionChosen(sender.tab, msg);
      return false;
    case 'nc:fetch-css':
      (async () => {
        const texts = await Promise.all((msg.urls || []).map((u) => fetch(u, { credentials: 'omit' }).then((r) => (r.ok ? r.text() : '')).catch(() => '')));
        sendResponse({ texts });
      })();
      return true;
    case 'nc:choose-desktop':
      chrome.desktopCapture.chooseDesktopMedia(msg.sources || ['screen', 'window', 'tab'], sender.tab, (streamId) => sendResponse({ streamId }));
      return true;
    case 'nc:frozen-state':
      (async () => {
        try { const r = await chrome.tabs.sendMessage(msg.tabId, { type: 'nc:ping' }); sendResponse({ frozen: !!r?.frozen }); }
        catch { sendResponse({ frozen: false }); }
      })();
      return true;
    default:
      return false;
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab = tab?.id ? tab : await activeTab();
  switch (command) {
    case 'capture-area': return startCapture('area', tab);
    case 'capture-full': return startCapture('full', tab);
    case 'capture-visible': return startCapture('visible', tab);
    case 'capture-element': return startCapture('element', tab);
    case 'freeze-hover': return toggleFreeze(tab, 0);
    case 'start-recording': return openRecorder(tab);
  }
});

// ------------------------------------------------------------------ context menu & install
chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    const items = [
      ['nc-area', 'Capture selected area'],
      ['nc-visible', 'Capture visible part'],
      ['nc-full', 'Capture full page'],
      ['nc-element', 'Capture a page element'],
      ['nc-delayed', 'Delayed capture (keeps hover menus open)'],
      ['nc-freeze', 'Freeze / unfreeze hover menus'],
      ['nc-record', 'Record screen']
    ];
    for (const [id, title] of items) chrome.contextMenus.create({ id, title, contexts: ['page', 'image', 'selection', 'link', 'frame'] });
  });
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#welcome') });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const map = { 'nc-area': 'area', 'nc-visible': 'visible', 'nc-full': 'full', 'nc-element': 'element', 'nc-delayed': 'delayed' };
  if (map[info.menuItemId]) startCapture(map[info.menuItemId], tab);
  else if (info.menuItemId === 'nc-freeze') toggleFreeze(tab, 3);
  else if (info.menuItemId === 'nc-record') openRecorder(tab);
});
