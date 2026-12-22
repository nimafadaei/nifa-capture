// Nifa Capture — screen recorder controller page.
import { getSettings, setSettings, applyTheme, QUALITY_PRESETS, buildFilename, formatBytes, formatDuration } from '../lib/settings.js';
import { putCapture, getCapture, deleteCapture, makeThumb } from '../lib/db.js';
import { fixWebmDuration } from '../lib/webm-fix.js';
import { icon, hydrateIcons, initTooltips } from '../shared/icons.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const OVERLAY = 'src/content/rec-overlay.js';

let settings;
let myTab;
let targetTab = null;
const st = {
  source: 'tab', quality: 'balanced', format: 'auto',
  recorder: null, chunks: [], stream: null, videoTrack: null, extraStreams: [],
  audioCtx: null, micGain: null, sysGain: null, micMuted: false, sysMuted: false,
  startedAt: 0, pausedAt: 0, pausedTotal: 0, timer: 0, mime: '', injected: new Set(),
  resultId: null, resultBlob: null, resultMeta: null, stopping: false
};

const FORMATS = [
  ['auto', 'Auto (best available)'],
  ['webm-vp9', 'WebM · VP9 — smallest, sharp text'],
  ['webm-av1', 'WebM · AV1 — smallest, heavy CPU'],
  ['webm-vp8', 'WebM · VP8 — widest compatibility'],
  ['mp4-h264', 'MP4 · H.264 — plays everywhere']
];
const MIME = {
  'webm-vp9': ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'],
  'webm-av1': ['video/webm;codecs=av01,opus', 'video/webm;codecs=av1,opus'],
  'webm-vp8': ['video/webm;codecs=vp8,opus', 'video/webm'],
  'mp4-h264': ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4']
};
const supported = (f) => MIME[f].some((m) => MediaRecorder.isTypeSupported(m));

function pickMime(format, hasAudio) {
  const order = format === 'auto' ? ['webm-vp9', 'webm-vp8', 'mp4-h264'] : [format, 'webm-vp9', 'webm-vp8'];
  for (const f of order) {
    for (let m of MIME[f]) {
      if (!hasAudio) m = m.replace(/,(opus|mp4a\.40\.2)/, '');
      if (MediaRecorder.isTypeSupported(m)) return m;
    }
  }
  return '';
}

let toastT = 0;
function toast(html, ms = 2600) { const t = $('#toast'); t.innerHTML = html; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms); }
function showView(id) { for (const v of ['setupView', 'recView', 'resultView']) $(`#${v}`).hidden = v !== id; }
function setError(msg) { const e = $('#setupError'); e.hidden = !msg; e.textContent = msg || ''; }

// ------------------------------------------------------------------ setup UI
function qualityOf() {
  if (st.quality === 'custom') return { height: +$('#cHeight').value, fps: +$('#cFps').value, kbps: +$('#cKbps').value || 3000 };
  return QUALITY_PRESETS[st.quality];
}

function renderPresets() {
  const box = $('#presets');
  box.innerHTML = '';
  const entries = [...Object.entries(QUALITY_PRESETS), ['custom', { label: 'Custom', note: 'Your own resolution, fps & bitrate' }]];
  for (const [key, p] of entries) {
    const b = document.createElement('button');
    b.className = `preset${st.quality === key ? ' on' : ''}`;
    const spec = key === 'custom' ? '—' : `${p.height >= 2160 ? '4K' : `${p.height}p`} · ${p.fps}fps`;
    b.innerHTML = `<b>${p.label}${key === 'balanced' ? ' ★' : ''}</b><span class="spec">${spec}</span><small>${p.note}</small>`;
    b.addEventListener('click', () => { st.quality = key; setSettings({ recQuality: key }); renderPresets(); });
    box.appendChild(b);
  }
  $('#customRow').hidden = st.quality !== 'custom';
  updateEstimate();
}

function updateEstimate() {
  const q = qualityOf();
  const mbPerMin = ((q.kbps + 128) * 60) / 8 / 1024;
  $('#sizeEstimate').textContent = `≈ ${mbPerMin < 10 ? mbPerMin.toFixed(1) : Math.round(mbPerMin)} MB per minute (max) — static screens use much less`;
}

function renderSources() {
  document.querySelectorAll('.source').forEach((b) => {
    b.classList.toggle('on', b.dataset.src === st.source);
    if (b.dataset.src === 'tab') b.classList.toggle('disabled', !targetTab);
  });
  const sysHint = { tab: 'Sound playing in the recorded tab', window: 'Sound from the current tab', screen: 'All sound from your computer' }[st.source];
  $('#sysHint').textContent = sysHint;
  $('#sysNote').textContent = st.source === 'screen'
    ? 'In the share dialog, keep “Also share system audio” switched on.'
    : st.source === 'window' ? 'Chrome can’t capture a window’s audio directly — the active tab’s sound is recorded instead.' : 'The tab stays audible for you while recording.';
  updateAudioUi();
}

function updateAudioUi() {
  const mic = $('#micOn').checked, sys = $('#sysOn').checked;
  $('#micIco').className = `opt-ico ${mic ? 'on' : 'off'}`;
  $('#micIco').innerHTML = icon(mic ? 'mic' : 'micoff');
  $('#sysIco').className = `opt-ico ${sys ? 'on' : 'off'}`;
  $('#sysIco').innerHTML = icon(sys ? 'speaker' : 'speakeroff');
  $('#micBody').classList.toggle('off', !mic);
  const txt = mic && sys ? 'Recording <b>your voice</b> and <b>computer sound</b>'
    : mic ? 'Recording <b>only your voice</b> (system sound muted)'
      : sys ? 'Recording <b>only computer sound</b> (microphone muted)'
        : 'Recording <b>without any audio</b>';
  $('#audioSummary').innerHTML = `${icon(mic || sys ? 'speaker' : 'speakeroff')} ${txt}`;
  if (mic && !$('#setupView').hidden) startMicMeter(); else stopMicMeter();
}

// mic level meter in the setup view
let meter = null;
async function startMicMeter() {
  stopMicMeter();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
    await listMics();
    const ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const data = new Uint8Array(an.fftSize);
    const tick = () => {
      if (!meter) return;
      an.getByteTimeDomainData(data);
      let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      $('#micLevel').style.width = `${Math.min(100, (peak / 128) * 160)}%`;
      meter.raf = requestAnimationFrame(tick);
    };
    meter = { stream, ctx, raf: 0 };
    tick();
  } catch (e) {
    $('#micLevel').style.width = '0';
    setError(`Microphone unavailable: ${e.message || e}. Allow microphone access for this page (lock icon in the address bar) or turn the microphone off.`);
  }
}
function stopMicMeter() {
  if (!meter) return;
  cancelAnimationFrame(meter.raf);
  meter.stream.getTracks().forEach((t) => t.stop());
  meter.ctx.close();
  meter = null;
}
function micConstraints() {
  const id = $('#micSelect').value;
  const ns = $('#noiseOn').checked;
  return { deviceId: id ? { exact: id } : undefined, echoCancellation: ns, noiseSuppression: ns, autoGainControl: true };
}
async function listMics() {
  const sel = $('#micSelect');
  const cur = sel.value || settings.recMicDeviceId;
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
  sel.innerHTML = devs.map((d) => `<option value="${d.deviceId === 'default' ? '' : d.deviceId}">${(d.label || 'Microphone').replace(/</g, '&lt;')}</option>`).join('');
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

// ------------------------------------------------------------------ recording
async function getVideoStream(q, wantSys) {
  const H = q.height || 4320;
  if (st.source === 'tab') {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: targetTab.id, consumerTabId: myTab.id });
    const video = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxHeight: H, maxWidth: Math.round(H * 3), maxFrameRate: q.fps, minFrameRate: Math.min(q.fps, 15) } };
    const audio = wantSys ? { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } : false;
    return { stream: await navigator.mediaDevices.getUserMedia({ video, audio }), tabAudio: wantSys };
  }
  const video = { frameRate: { ideal: q.fps, max: q.fps }, cursor: 'always', displaySurface: st.source === 'screen' ? 'monitor' : 'window' };
  if (q.height) video.height = { max: q.height };
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video,
    audio: wantSys && st.source === 'screen' ? { suppressLocalAudioPlayback: false } : false,
    selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: wantSys ? 'include' : 'exclude',
    monitorTypeSurfaces: 'include', preferCurrentTab: false
  });
  return { stream, tabAudio: false };
}

async function start() {
  setError('');
  stopMicMeter();
  const q = qualityOf();
  const wantMic = $('#micOn').checked, wantSys = $('#sysOn').checked;
  const btn = $('#startBtn');
  btn.disabled = true;
  try {
    const { stream: vStream, tabAudio } = await getVideoStream(q, wantSys);
    st.stream = vStream;
    st.videoTrack = vStream.getVideoTracks()[0];
    if (!st.videoTrack) throw new Error('No video was shared.');
    try { st.videoTrack.contentHint = 'detail'; } catch { /* ignore */ }

    // ---- audio mixing
    const ctx = new AudioContext();
    st.audioCtx = ctx;
    const dest = ctx.createMediaStreamDestination();
    let audioCount = 0;
    let sysTrack = vStream.getAudioTracks()[0];
    if (wantSys && !sysTrack && st.source === 'window' && targetTab) {
      // windows can't share audio — grab the current tab's sound instead
      try {
        const id = await chrome.tabCapture.getMediaStreamId({ targetTabId: targetTab.id, consumerTabId: myTab.id });
        const a = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id } }, video: false });
        st.extraStreams.push(a);
        sysTrack = a.getAudioTracks()[0];
      } catch (e) { console.warn('tab audio unavailable', e); }
    }
    if (sysTrack) {
      const src = ctx.createMediaStreamSource(new MediaStream([sysTrack]));
      st.sysGain = ctx.createGain();
      src.connect(st.sysGain).connect(dest);
      if (tabAudio || st.source === 'window') src.connect(ctx.destination); // keep the tab audible
      audioCount++;
    } else if (wantSys && st.source === 'screen') {
      toast('System audio was not shared — recording continues without it', 4000);
    }
    if (wantMic) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(), video: false });
        st.extraStreams.push(mic);
        const src = ctx.createMediaStreamSource(mic);
        st.micGain = ctx.createGain();
        src.connect(st.micGain).connect(dest);
        audioCount++;
      } catch (e) {
        toast(`Microphone unavailable (${e.message || e}) — recording without it`, 4500);
      }
    }
    if (ctx.state === 'suspended') await ctx.resume();

    const tracks = [st.videoTrack, ...(audioCount ? dest.stream.getAudioTracks() : [])];
    const mixed = new MediaStream(tracks);
    st.mime = pickMime(st.format, audioCount > 0);
    if (!st.mime) throw new Error('This browser cannot record video (no supported codec).');

    const s = st.videoTrack.getSettings();
    const refPixels = (q.height || 1080) * ((q.height || 1080) * 16 / 9);
    const actual = (s.width || 1920) * (s.height || 1080);
    let bps = q.kbps * 1000 * Math.min(1.6, Math.max(0.35, Math.pow(actual / refPixels, 0.8)));
    if (/av01|av1/.test(st.mime)) bps *= 0.75;
    if (/mp4/.test(st.mime)) bps *= 1.25;
    st.recorder = new MediaRecorder(mixed, { mimeType: st.mime, videoBitsPerSecond: Math.round(bps), audioBitsPerSecond: 128000 });
    st.chunks = [];
    st.recorder.ondataavailable = (e) => { if (e.data && e.data.size) st.chunks.push(e.data); };
    st.recorder.onstop = finalize;
    st.recorder.onerror = (e) => { console.error(e); toast(`Recorder error: ${e.error?.message || e}`, 5000); };
    st.videoTrack.addEventListener('ended', () => stop());

    $('#livePreview').srcObject = new MediaStream([st.videoTrack]);
    $('#livePreview').play().catch(() => {});
    $('#recMeta').textContent = `${s.width || '?'}×${s.height || '?'} · ${Math.round(s.frameRate || q.fps)} fps · ${st.mime.split(';')[0].replace('video/', '').toUpperCase()} · ${(bps / 1e6).toFixed(1)} Mbps`;

    // show the recorded tab, then count down there
    const focusTab = st.source !== 'screen' ? targetTab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (targetTab && st.source !== 'screen') {
      await chrome.tabs.update(targetTab.id, { active: true }).catch(() => {});
      await chrome.windows.update(targetTab.windowId, { focused: true }).catch(() => {});
    }
    showView('recView');
    const cd = +$('#countdownSel').value;
    if ($('#toolbarOn').checked || $('#rippleOn').checked || $('#haloOn').checked || $('#camOn').checked || cd) {
      const t = targetTab || focusTab;
      if (t && st.source !== 'screen') await injectOverlay(t.id);
    }
    if (cd) await countdown(cd);
    if (st.videoTrack.readyState === 'ended') throw new Error('Sharing was stopped.');

    st.recorder.start(1000);
    st.startedAt = Date.now(); st.pausedTotal = 0; st.pausedAt = 0;
    st.timer = setInterval(tick, 250);
    tick();
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
    chrome.action.setBadgeText({ text: 'REC' });
    await chrome.storage.session.set({ recState: { recorderTabId: myTab.id, recording: true, targetTabId: targetTab?.id || null, startedAt: st.startedAt } });
    broadcast();
    persistChoices();
  } catch (e) {
    console.error(e);
    cleanup();
    showView('setupView');
    const msg = String(e?.message || e);
    if (/Permission denied|NotAllowed/i.test(msg)) setError('Recording was cancelled or permission was denied.');
    else if (/invoked|activeTab|Extension has not been invoked/i.test(msg)) setError('Chrome needs you to start “This tab” recording from the page itself: go to the tab, click the Nifa Capture icon (or press Alt+Shift+R) and choose Record. Or pick “Chrome window”.');
    else setError(msg);
    updateAudioUi();
  } finally {
    btn.disabled = false;
  }
}

function elapsed() {
  if (!st.startedAt) return 0;
  const now = st.pausedAt || Date.now();
  return now - st.startedAt - st.pausedTotal;
}

function tick() {
  $('#timer').textContent = formatDuration(elapsed());
  document.title = `● ${formatDuration(elapsed())} — Recording`;
}

async function countdown(n) {
  const big = $('#bigCountdown');
  for (const id of st.injected) chrome.tabs.sendMessage(id, { type: 'rec:countdown', seconds: n }).catch(() => {});
  if (!st.injected.size) big.hidden = false;
  for (let i = n; i > 0; i--) { big.textContent = i; await new Promise((r) => setTimeout(r, 1000)); }
  big.hidden = true;
}

function togglePause() {
  const r = st.recorder;
  if (!r) return;
  if (r.state === 'recording') { r.pause(); st.pausedAt = Date.now(); }
  else if (r.state === 'paused') { r.resume(); st.pausedTotal += Date.now() - st.pausedAt; st.pausedAt = 0; }
  const paused = r.state === 'paused';
  $('.rec-status').classList.toggle('paused', paused);
  $('#recLabel').textContent = paused ? 'Paused' : 'Recording';
  $('#pauseBtn').innerHTML = icon(paused ? 'play' : 'pause');
  chrome.action.setBadgeText({ text: paused ? '❚❚' : 'REC' });
  broadcast();
}

function setMic(muted) {
  st.micMuted = muted;
  if (st.micGain) st.micGain.gain.value = muted ? 0 : 1;
  $('#micBtn').classList.toggle('muted', muted);
  $('#micBtn').innerHTML = icon(muted ? 'micoff' : 'mic');
  broadcast();
}
function setSys(muted) {
  st.sysMuted = muted;
  if (st.sysGain) st.sysGain.gain.value = muted ? 0 : 1;
  $('#sysBtn').classList.toggle('muted', muted);
  $('#sysBtn').innerHTML = icon(muted ? 'speakeroff' : 'speaker');
  broadcast();
}

function stop() {
  if (!st.recorder || st.stopping) return;
  st.stopping = true;
  // grab a thumbnail frame before tracks stop
  try {
    const v = $('#livePreview');
    if (v.videoWidth) {
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
      c.getContext('2d').drawImage(v, 0, 0);
      st.thumbSource = c.transferToImageBitmap();
    }
  } catch { /* ignore */ }
  if (st.recorder.state !== 'inactive') st.recorder.stop();
  else finalize();
}

async function finalize() {
  const duration = elapsed();
  const w = $('#livePreview').videoWidth, h = $('#livePreview').videoHeight;
  clearInterval(st.timer);
  const baseType = st.mime.split(';')[0];
  let blob = new Blob(st.chunks, { type: baseType });
  if (baseType === 'video/webm') blob = await fixWebmDuration(blob, duration);
  const meta = {
    type: 'video', blob, mime: st.mime, duration, width: w, height: h,
    title: targetTab?.title ? `Recording — ${targetTab.title}` : 'Screen recording',
    url: targetTab?.url || '', createdAt: Date.now(), source: st.source
  };
  try { meta.thumb = st.thumbSource ? await makeThumb(st.thumbSource) : ''; } catch { meta.thumb = ''; }
  cleanup();
  st.resultId = null; st.downloaded = false;
  settings.keepHistory = (await getSettings()).keepHistory;
  try {
    if (settings.keepHistory) st.resultId = await putCapture(meta);
  } catch (e) { console.warn('could not store recording', e); }
  st.resultBlob = blob; st.resultMeta = meta;
  showResult(meta, blob);
  chrome.tabs.update(myTab.id, { active: true }).catch(() => {});
  chrome.windows.update(myTab.windowId, { focused: true }).catch(() => {});
}

function cleanup() {
  clearInterval(st.timer);
  for (const id of st.injected) chrome.tabs.sendMessage(id, { type: 'rec:end' }).catch(() => {});
  st.injected.clear();
  st.stream?.getTracks().forEach((t) => t.stop());
  st.extraStreams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  st.extraStreams = [];
  st.audioCtx?.close().catch(() => {});
  st.audioCtx = null; st.micGain = null; st.sysGain = null;
  st.recorder = null; st.stream = null; st.stopping = false;
  $('#livePreview').srcObject = null;
  chrome.action.setBadgeText({ text: '' });
  chrome.storage.session.set({ recState: { recorderTabId: myTab.id, recording: false } });
  document.title = 'Nifa Capture — Screen Recorder';
}

// ------------------------------------------------------------------ on-page overlay
function overlayOptions() {
  return {
    toolbar: $('#toolbarOn').checked, ripple: $('#rippleOn').checked, halo: $('#haloOn').checked,
    webcam: $('#camOn').checked, inkFade: settings.recInkFade, hasMic: !!st.micGain
  };
}

async function injectOverlay(tabId) {
  if (st.injected.has(tabId)) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (/^(chrome|edge|about|chrome-extension|devtools):/i.test(tab.url || '') || /chromewebstore\.google\.com|chrome\.google\.com\/webstore/.test(tab.url || '')) return;
    await chrome.scripting.executeScript({ target: { tabId }, files: [OVERLAY] });
    await chrome.tabs.sendMessage(tabId, { type: 'rec:init', options: overlayOptions(), state: stateMsg() });
    st.injected.add(tabId);
  } catch (e) { console.warn('overlay injection failed', e); }
}

function stateMsg() {
  return { recording: !!st.recorder, paused: st.recorder?.state === 'paused', elapsed: elapsed(), micMuted: st.micMuted, sysMuted: st.sysMuted, hasMic: !!st.micGain, hasSys: !!st.sysGain };
}

function broadcast() {
  const m = { type: 'rec:state', state: stateMsg() };
  for (const id of st.injected) chrome.tabs.sendMessage(id, m).catch(() => st.injected.delete(id));
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (!st.recorder || st.source === 'tab' || !wantsOverlay()) return;
  if (tabId !== myTab.id) injectOverlay(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!st.recorder || info.status !== 'complete' || !wantsOverlay()) return;
  st.injected.delete(tabId);
  if ((st.source === 'tab' && tabId === targetTab?.id) || (st.source !== 'tab' && tab.active && tabId !== myTab.id)) injectOverlay(tabId);
});
const wantsOverlay = () => $('#toolbarOn').checked || $('#rippleOn').checked || $('#haloOn').checked || $('#camOn').checked;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'rec:control') {
    if (msg.action === 'stop') stop();
    else if (msg.action === 'pause') togglePause();
    else if (msg.action === 'mic') setMic(!st.micMuted);
    else if (msg.action === 'sys') setSys(!st.sysMuted);
  } else if (msg?.type === 'rec:command' && msg.command === 'stop') {
    stop();
  }
});

// ------------------------------------------------------------------ result view
function showResult(meta, blob) {
  showView('resultView');
  const v = $('#resultVideo');
  if (v.src) URL.revokeObjectURL(v.src);
  v.src = URL.createObjectURL(blob);
  const ext = (meta.mime || blob.type).includes('mp4') ? 'mp4' : 'webm';
  $('#fileName').value = buildFilename(settings.filenameTemplate, { url: meta.url, title: meta.title, ext, date: new Date(meta.createdAt) }).replace(/\.\w+$/, '');
  const codec = (meta.mime || '').match(/codecs=([^,;]+)/)?.[1] || '';
  const facts = [
    ['Duration', formatDuration(meta.duration || 0)],
    ['Size', formatBytes(blob.size)],
    ['Resolution', meta.width ? `${meta.width}×${meta.height}` : '—'],
    ['Format', `${ext.toUpperCase()}${codec ? ` · ${codec.toUpperCase().replace('AVC1.64003', 'H.264').replace(/^AVC1.*/, 'H.264')}` : ''}`],
    ['Average', meta.duration ? `${((blob.size * 8) / (meta.duration / 1000) / 1e6).toFixed(2)} Mbps` : '—']
  ];
  $('#facts').innerHTML = facts.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('');
  $('#keepNote').textContent = st.resultId
    ? 'Recordings are kept in your local Library until you delete them.'
    : 'This recording is not in your Library. Download it before you close this tab.';
  $('#resultTitle').textContent = meta.title || 'Your recording';
}

async function downloadResult() {
  const blob = st.resultBlob;
  if (!blob) return;
  const ext = (st.resultMeta?.mime || blob.type).includes('mp4') ? 'mp4' : 'webm';
  const name = `${($('#fileName').value || 'recording').replace(/[\\/:*?"<>|]+/g, '-')}.${ext}`;
  const url = URL.createObjectURL(blob);
  try { await chrome.downloads.download({ url, filename: name, saveAs: settings.askWhereToSave }); st.downloaded = true; toast(`${icon('check')} Saved ${name}`); }
  catch { const a = document.createElement('a'); a.href = url; a.download = name; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/** True when closing this tab would lose the recording. */
const unsaved = () => !!st.resultBlob && !st.resultId && !st.downloaded;

async function frameToEditor() {
  const v = $('#resultVideo');
  if (!v.videoWidth) return;
  const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const id = await putCapture({ type: 'image', temp: !settings.keepHistory, blob, width: c.width, height: c.height, thumb: await makeThumb(blob), title: `Frame at ${formatDuration(v.currentTime * 1000)}`, url: st.resultMeta?.url || '', createdAt: Date.now(), dpr: 1, mode: 'frame' });
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/editor/editor.html?id=${id}`) });
}

// ------------------------------------------------------------------ persistence of choices
function persistChoices() {
  setSettings({
    recSource: st.source, recMic: $('#micOn').checked, recSystemAudio: $('#sysOn').checked, recMicDeviceId: $('#micSelect').value,
    recQuality: st.quality, recFormat: st.format, recCountdown: +$('#countdownSel').value, recShowToolbar: $('#toolbarOn').checked,
    recClickRipple: $('#rippleOn').checked, recCursorHalo: $('#haloOn').checked, recWebcam: $('#camOn').checked,
    recNoiseSuppression: $('#noiseOn').checked,
    recCustomHeight: +$('#cHeight').value, recCustomFps: +$('#cFps').value, recCustomKbps: +$('#cKbps').value
  });
}

// ------------------------------------------------------------------ init
(async function init() {
  settings = await getSettings();
  applyTheme(settings.theme);
  hydrateIcons();
  initTooltips($('#tip'));
  myTab = await chrome.tabs.getCurrent();

  const viewId = params.get('view');
  if (viewId) {
    const rec = await getCapture(viewId);
    if (rec?.blob) { st.resultId = viewId; st.resultBlob = rec.blob; st.resultMeta = rec; showResult(rec, rec.blob); }
    else showView('setupView');
  }

  const tid = +params.get('target');
  if (tid) { try { targetTab = await chrome.tabs.get(tid); } catch { targetTab = null; } }
  $('#targetInfo').innerHTML = targetTab
    ? `Ready to record <b>${(targetTab.title || targetTab.url || 'this tab').replace(/</g, '&lt;')}</b> — or pick a window / your whole screen.`
    : 'Choose a Chrome window or your entire screen. (Open the recorder from a web page to record a single tab.)';

  st.source = settings.recSource === 'tab' && !targetTab ? 'window' : settings.recSource;
  st.quality = settings.recQuality;
  st.format = settings.recFormat;
  $('#micOn').checked = settings.recMic;
  $('#sysOn').checked = settings.recSystemAudio;
  $('#noiseOn').checked = settings.recNoiseSuppression;
  $('#toolbarOn').checked = settings.recShowToolbar;
  $('#rippleOn').checked = settings.recClickRipple;
  $('#haloOn').checked = settings.recCursorHalo;
  $('#camOn').checked = settings.recWebcam;
  $('#countdownSel').value = String(settings.recCountdown);
  $('#cHeight').value = String(settings.recCustomHeight);
  $('#cFps').value = String(settings.recCustomFps);
  $('#cKbps').value = settings.recCustomKbps;

  const fsel = $('#formatSel');
  fsel.innerHTML = FORMATS.filter(([k]) => k === 'auto' || supported(k)).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
  fsel.value = [...fsel.options].some((o) => o.value === st.format) ? st.format : 'auto';
  fsel.addEventListener('change', () => { st.format = fsel.value; setSettings({ recFormat: st.format }); });

  document.querySelectorAll('.source').forEach((b) => b.addEventListener('click', () => { st.source = b.dataset.src; setSettings({ recSource: st.source }); renderSources(); }));
  for (const id of ['#micOn', '#sysOn']) $(id).addEventListener('change', () => { persistChoices(); updateAudioUi(); });
  $('#micSelect').addEventListener('change', () => { persistChoices(); if ($('#micOn').checked) startMicMeter(); });
  $('#noiseOn').addEventListener('change', persistChoices);
  for (const id of ['#toolbarOn', '#rippleOn', '#haloOn', '#countdownSel', '#cHeight', '#cFps', '#cKbps']) $(id).addEventListener('change', () => { persistChoices(); updateEstimate(); });
  $('#camOn').addEventListener('change', async () => {
    persistChoices();
    if ($('#camOn').checked) {
      try { const s = await navigator.mediaDevices.getUserMedia({ video: true }); s.getTracks().forEach((t) => t.stop()); }
      catch (e) { $('#camOn').checked = false; setError(`Camera unavailable: ${e.message || e}`); }
    }
  });

  $('#startBtn').addEventListener('click', start);
  $('#pauseBtn').addEventListener('click', togglePause);
  $('#stopBtn').addEventListener('click', stop);
  $('#micBtn').addEventListener('click', () => setMic(!st.micMuted));
  $('#sysBtn').addEventListener('click', () => setSys(!st.sysMuted));
  $('#gotoBtn').addEventListener('click', () => { if (targetTab) { chrome.tabs.update(targetTab.id, { active: true }); chrome.windows.update(targetTab.windowId, { focused: true }); } });
  $('#downloadBtn').addEventListener('click', downloadResult);
  $('#snapBtn').addEventListener('click', frameToEditor);
  $('#newBtn').addEventListener('click', () => { if (unsaved() && !confirm('This recording has not been downloaded and will be lost. Continue?')) return; st.resultBlob = null; const v = $('#resultVideo'); v.pause(); showView('setupView'); updateAudioUi(); });
  $('#deleteBtn').addEventListener('click', async () => {
    if (!confirm('Delete this recording permanently?')) return;
    if (st.resultId) await deleteCapture(st.resultId);
    st.resultBlob = null; st.resultId = null;
    showView('setupView'); updateAudioUi();
    toast('Recording deleted');
  });
  window.addEventListener('beforeunload', (e) => { if (st.recorder || unsaved()) { e.preventDefault(); e.returnValue = ''; } });

  await chrome.storage.session.set({ recState: { recorderTabId: myTab.id, recording: false } });
  renderSources();
  renderPresets();
  if (viewId && st.resultBlob) stopMicMeter();
})();
