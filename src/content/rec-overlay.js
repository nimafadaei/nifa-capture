// Nifa Capture — on-page recording overlay: control bar, live drawing, spotlight, click ripples, cursor halo, webcam bubble.
(() => {
  if (window.__nifaRec) return;
  window.__nifaRec = true;

  const I = {
    grip: '<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>',
    play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4"/>',
    micoff: '<path d="m2 2 20 20M9 9v2a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23M12 19v3"/>',
    cursor: '<path d="m4 4 7.07 17 2.51-7.39L21 11.07z"/>',
    pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    marker: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
    arrow: '<path d="M5 19 19 5M9 5h10v10"/>',
    rect: '<rect x="3" y="5" width="18" height="14" rx="2"/>',
    ellipse: '<circle cx="12" cy="12" r="9"/>',
    spot: '<path d="M2 2h20v20H2z" stroke-opacity=".4"/><circle cx="12" cy="12" r="5"/>',
    eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21M22 21H7M5 11l9 9"/>',
    ripple: '<circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="6" stroke-opacity=".6"/><circle cx="12" cy="12" r="10" stroke-opacity=".3"/>',
    halo: '<circle cx="12" cy="12" r="9" stroke-opacity=".4"/><path d="m9 8 7 3-3 1-1 3z" fill="currentColor"/>',
    fade: '<path d="M12 2a10 10 0 1 0 10 10" stroke-dasharray="2 3"/><path d="M12 6v6l4 2"/>',
    min: '<path d="M5 12h14"/>',
    cam: '<circle cx="12" cy="10" r="8"/><circle cx="12" cy="10" r="3"/>'
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${I[n]}</svg>`;
  const COLORS = ['#ff3b5c', '#ffd60a', '#30d158', '#0a84ff', '#ffffff'];

  let opts = {}, state = {}, tool = null, color = COLORS[0], strokes = [], cur = null, fade = false;
  let tickTimer = 0, startedLocal = 0, baseElapsed = 0;

  const host = document.createElement('nifa-rec-ui');
  host.setAttribute('data-nifa-capture-ui', '');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    *{box-sizing:border-box;font-family:Inter,"Segoe UI",system-ui,Tahoma,sans-serif}
    canvas{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none}
    canvas.draw{pointer-events:auto;cursor:crosshair}
    .bar{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:6px;
      background:rgba(16,16,24,.94);border:1px solid rgba(255,255,255,.1);border-radius:16px;box-shadow:0 14px 40px rgba(0,0,0,.45);
      pointer-events:auto;color:#eee;backdrop-filter:blur(10px);user-select:none}
    .bar.min .full{display:none}
    button{width:34px;height:34px;border:0;border-radius:10px;background:transparent;color:#d4d4e0;display:grid;place-items:center;cursor:pointer;padding:0}
    button:hover{background:rgba(255,255,255,.1);color:#fff}
    button.on{background:linear-gradient(135deg,#7c3aed,#2563eb);color:#fff}
    button.muted{color:#f87171;background:rgba(239,68,68,.15)}
    button.stop{background:#ef4444;color:#fff}
    button.stop:hover{background:#dc2626}
    svg{width:18px;height:18px}
    .grip{cursor:grab;width:22px;color:#777}
    .grip:active{cursor:grabbing}
    .time{display:flex;align-items:center;gap:7px;font:700 13px ui-monospace,Consolas,monospace;padding:0 10px 0 6px;color:#fff;min-width:78px}
    .dot{width:9px;height:9px;border-radius:50%;background:#ef4444;animation:b 1.2s infinite}
    .paused .dot{background:#f59e0b;animation:none}
    @keyframes b{50%{opacity:.3}}
    .sep{width:1px;height:22px;background:rgba(255,255,255,.12);margin:0 4px}
    .sw{width:18px;height:18px;border-radius:50%;border:2px solid transparent;margin:0 2px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.25)}
    .sw.on{outline:2px solid #fff;outline-offset:2px}
    .ripple{position:fixed;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:3px solid rgba(124,58,237,.9);pointer-events:none;animation:r .55s ease-out forwards}
    @keyframes r{to{transform:scale(3.6);opacity:0}}
    .halo{position:fixed;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;background:radial-gradient(circle,rgba(255,214,10,.42),rgba(255,214,10,.12) 60%,transparent 70%);pointer-events:none;display:none;transition:transform .08s}
    .count{position:fixed;inset:0;display:grid;place-items:center;font:800 170px Inter,"Segoe UI",sans-serif;color:#fff;background:rgba(0,0,0,.45);text-shadow:0 10px 40px rgba(0,0,0,.4);pointer-events:none}
    .cam{position:fixed;left:24px;bottom:24px;width:190px;height:190px;border-radius:50%;overflow:hidden;pointer-events:auto;cursor:grab;
      box-shadow:0 12px 34px rgba(0,0,0,.45);border:3px solid #fff;background:#111}
    .cam iframe{width:100%;height:100%;border:0;pointer-events:none}
    .cam .size{position:absolute;right:16px;bottom:16px;width:26px;height:26px;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;font:700 12px sans-serif;opacity:0;transition:opacity .2s}
    .cam:hover .size{opacity:1}
    .tip{position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);background:#111;color:#fff;font-size:11.5px;padding:5px 8px;border-radius:6px;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .15s}
  </style>
  <canvas id="ink"></canvas>
  <div class="halo" id="halo"></div>
  <div class="bar" id="bar">
    <button class="grip" id="grip" title="Drag to move">${svg('grip')}</button>
    <div class="time" id="time"><span class="dot"></span><span id="clock">00:00</span></div>
    <button id="pause" title="Pause / resume">${svg('pause')}</button>
    <button id="stop" class="stop" title="Stop recording (Alt+Shift+R)">${svg('stop')}</button>
    <button id="mic" title="Mute / unmute microphone">${svg('mic')}</button>
    <span class="full" style="display:contents">
      <span class="sep"></span>
      <button data-tool="" title="Interact with page (Esc)" class="on">${svg('cursor')}</button>
      <button data-tool="pen" title="Pen">${svg('pen')}</button>
      <button data-tool="marker" title="Highlighter">${svg('marker')}</button>
      <button data-tool="arrow" title="Arrow">${svg('arrow')}</button>
      <button data-tool="rect" title="Rectangle">${svg('rect')}</button>
      <button data-tool="ellipse" title="Circle">${svg('ellipse')}</button>
      <button data-tool="spot" title="Spotlight — dim everything else">${svg('spot')}</button>
      <span class="sep"></span>
      <span id="colors" style="display:flex;align-items:center"></span>
      <span class="sep"></span>
      <button id="clear" title="Clear drawings (C)">${svg('eraser')}</button>
      <button id="fade" title="Auto-fade drawings">${svg('fade')}</button>
      <button id="ripple" title="Click effects">${svg('ripple')}</button>
      <button id="haloBtn" title="Cursor spotlight">${svg('halo')}</button>
    </span>
    <button id="minBtn" title="Collapse / expand">${svg('min')}</button>
  </div>`;
  document.documentElement.appendChild(host);

  const $ = (s) => root.querySelector(s);
  const ink = $('#ink'), ctx = ink.getContext('2d');
  const bar = $('#bar');

  // colors
  COLORS.forEach((c) => {
    const b = document.createElement('button'); b.className = `sw${c === color ? ' on' : ''}`; b.style.background = c; b.title = c;
    b.style.width = b.style.height = '18px';
    b.addEventListener('click', () => { color = c; root.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); if (!tool) setTool('pen'); });
    $('#colors').appendChild(b);
  });

  function resize() {
    const d = devicePixelRatio || 1;
    ink.width = innerWidth * d; ink.height = innerHeight * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    redraw();
  }
  addEventListener('resize', resize);

  function setTool(t) {
    tool = t || null;
    root.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', (b.dataset.tool || null) === tool));
    ink.classList.toggle('draw', !!tool);
  }
  root.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

  // ---------------- drawing
  function drawArrow(s) {
    const { x1, y1, x2, y2 } = s;
    const a = Math.atan2(y2 - y1, x2 - x1), L = Math.max(16, s.w * 4);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - Math.cos(a) * L * 0.7, y2 - Math.sin(a) * L * 0.7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - L * Math.cos(a - 0.42), y2 - L * Math.sin(a - 0.42));
    ctx.lineTo(x2 - L * Math.cos(a + 0.42), y2 - L * Math.sin(a + 0.42));
    ctx.closePath(); ctx.fillStyle = s.color; ctx.fill();
  }
  function redraw() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const now = performance.now();
    const all = cur ? [...strokes, cur] : strokes;
    const spots = all.filter((s) => s.type === 'spot');
    if (spots.length) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, innerWidth, innerHeight);
      for (const s of spots) {
        const x = Math.min(s.x1, s.x2), y = Math.min(s.y1, s.y2), w = Math.abs(s.x2 - s.x1), h = Math.abs(s.y2 - s.y1);
        ctx.moveTo(x, y); ctx.lineTo(x, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y); ctx.closePath();
      }
      ctx.globalAlpha = alphaOf(spots[spots.length - 1], now);
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fill();
      ctx.restore();
    }
    for (const s of all) {
      if (s.type === 'spot') continue;
      ctx.save();
      ctx.globalAlpha = alphaOf(s, now) * (s.type === 'marker' ? 0.42 : 1);
      ctx.strokeStyle = s.color; ctx.lineWidth = s.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (s.type !== 'marker') { ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1; }
      if (s.type === 'pen' || s.type === 'marker') {
        const p = s.pts; ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
        for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
        const l = p[p.length - 1]; ctx.lineTo(l[0] + 0.01, l[1]); ctx.stroke();
      } else if (s.type === 'arrow') drawArrow(s);
      else if (s.type === 'rect') { ctx.beginPath(); ctx.roundRect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1), 6); ctx.stroke(); }
      else if (s.type === 'ellipse') { ctx.beginPath(); ctx.ellipse((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, Math.abs(s.x2 - s.x1) / 2, Math.abs(s.y2 - s.y1) / 2, 0, 0, Math.PI * 2); ctx.stroke(); }
      ctx.restore();
    }
  }
  function alphaOf(s, now) {
    if (!fade || !s.done) return 1;
    const t = now - s.done;
    return t < 2500 ? 1 : Math.max(0, 1 - (t - 2500) / 900);
  }
  let fadeRaf = 0;
  function fadeLoop() {
    cancelAnimationFrame(fadeRaf);
    if (!fade) return;
    const now = performance.now();
    const before = strokes.length;
    strokes = strokes.filter((s) => !s.done || now - s.done < 3400);
    redraw();
    if (strokes.length || before) fadeRaf = requestAnimationFrame(fadeLoop);
  }

  ink.addEventListener('pointerdown', (e) => {
    if (!tool) return;
    e.preventDefault();
    ink.setPointerCapture(e.pointerId);
    const w = tool === 'marker' ? 22 : 4;
    const c = tool === 'marker' && color === '#ffffff' ? '#ffd60a' : color;
    cur = tool === 'pen' || tool === 'marker'
      ? { type: tool, color: c, w, pts: [[e.clientX, e.clientY]] }
      : { type: tool, color: c, w, x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY };
    redraw();
  });
  ink.addEventListener('pointermove', (e) => {
    if (!cur) return;
    if (cur.pts) cur.pts.push([e.clientX, e.clientY]);
    else { cur.x2 = e.clientX; cur.y2 = e.clientY; }
    redraw();
  });
  const endStroke = () => {
    if (!cur) return;
    const tiny = !cur.pts && Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) < 4;
    if (!tiny) { cur.done = performance.now(); strokes.push(cur); }
    cur = null;
    redraw();
    if (fade) fadeLoop();
  };
  ink.addEventListener('pointerup', endStroke);
  ink.addEventListener('pointercancel', endStroke);

  // ---------------- effects
  function onDown(e) {
    if (!opts.ripple || e.button !== 0) return;
    const r = document.createElement('div'); r.className = 'ripple';
    r.style.left = `${e.clientX}px`; r.style.top = `${e.clientY}px`;
    root.appendChild(r);
    setTimeout(() => r.remove(), 600);
  }
  function onMove(e) {
    if (!opts.halo) return;
    const h = $('#halo'); h.style.display = 'block'; h.style.left = `${e.clientX}px`; h.style.top = `${e.clientY}px`;
  }
  addEventListener('pointerdown', onDown, true);
  addEventListener('pointermove', onMove, true);

  function syncToggles() {
    $('#ripple').classList.toggle('on', !!opts.ripple);
    $('#haloBtn').classList.toggle('on', !!opts.halo);
    $('#fade').classList.toggle('on', fade);
    if (!opts.halo) $('#halo').style.display = 'none';
    bar.style.display = opts.toolbar === false ? 'none' : 'flex';
  }
  $('#ripple').addEventListener('click', () => { opts.ripple = !opts.ripple; syncToggles(); });
  $('#haloBtn').addEventListener('click', () => { opts.halo = !opts.halo; syncToggles(); });
  $('#fade').addEventListener('click', () => { fade = !fade; strokes.forEach((s) => { s.done = performance.now(); }); syncToggles(); if (fade) fadeLoop(); });
  $('#clear').addEventListener('click', () => { strokes = []; redraw(); });
  $('#minBtn').addEventListener('click', () => bar.classList.toggle('min'));

  // ---------------- controls
  const send = (action) => chrome.runtime.sendMessage({ type: 'rec:control', action }).catch(() => {});
  $('#pause').addEventListener('click', () => send('pause'));
  $('#stop').addEventListener('click', () => send('stop'));
  $('#mic').addEventListener('click', () => send('mic'));

  function fmt(ms) { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  function applyState(s) {
    state = s || {};
    baseElapsed = state.elapsed || 0; startedLocal = performance.now();
    $('#time').classList.toggle('paused', !!state.paused);
    $('#pause').innerHTML = svg(state.paused ? 'play' : 'pause');
    $('#mic').innerHTML = svg(state.micMuted ? 'micoff' : 'mic');
    $('#mic').classList.toggle('muted', !!state.micMuted);
    $('#mic').style.display = state.hasMic ? '' : 'none';
    clearInterval(tickTimer);
    const upd = () => { $('#clock').textContent = fmt(baseElapsed + (state.paused || !state.recording ? 0 : performance.now() - startedLocal)); };
    upd();
    tickTimer = setInterval(upd, 500);
  }

  // drag the bar
  (() => {
    let d = null;
    $('#grip').addEventListener('pointerdown', (e) => {
      const r = bar.getBoundingClientRect();
      d = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      $('#grip').setPointerCapture(e.pointerId);
    });
    $('#grip').addEventListener('pointermove', (e) => {
      if (!d) return;
      bar.style.left = `${Math.max(4, Math.min(innerWidth - bar.offsetWidth - 4, e.clientX - d.dx))}px`;
      bar.style.top = `${Math.max(4, Math.min(innerHeight - bar.offsetHeight - 4, e.clientY - d.dy))}px`;
      bar.style.bottom = 'auto'; bar.style.transform = 'none';
    });
    $('#grip').addEventListener('pointerup', () => { d = null; });
  })();

  // ---------------- webcam bubble
  let cam = null;
  function showCam(on) {
    if (on && !cam) {
      cam = document.createElement('div'); cam.className = 'cam';
      const f = document.createElement('iframe');
      f.allow = 'camera; microphone';
      f.src = chrome.runtime.getURL('src/camera/camera.html');
      const size = document.createElement('button'); size.className = 'size'; size.textContent = '⤢'; size.title = 'Resize';
      cam.append(f, size);
      root.appendChild(cam);
      const sizes = [150, 190, 260, 340]; let si = 1;
      size.addEventListener('click', (e) => { e.stopPropagation(); si = (si + 1) % sizes.length; cam.style.width = cam.style.height = `${sizes[si]}px`; });
      let d = null;
      cam.addEventListener('pointerdown', (e) => { if (e.target === size) return; const r = cam.getBoundingClientRect(); d = { dx: e.clientX - r.left, dy: e.clientY - r.top }; cam.setPointerCapture(e.pointerId); cam.style.cursor = 'grabbing'; });
      cam.addEventListener('pointermove', (e) => { if (!d) return; cam.style.left = `${e.clientX - d.dx}px`; cam.style.top = `${e.clientY - d.dy}px`; cam.style.bottom = 'auto'; });
      cam.addEventListener('pointerup', () => { d = null; cam.style.cursor = 'grab'; });
    } else if (!on && cam) { cam.remove(); cam = null; }
  }

  // ---------------- countdown
  async function countdown(n) {
    const c = document.createElement('div'); c.className = 'count'; root.appendChild(c);
    for (let i = n; i > 0; i--) { c.textContent = i; await new Promise((r) => setTimeout(r, 1000)); }
    c.remove();
  }

  // ---------------- keyboard
  addEventListener('keydown', (e) => {
    if (!tool) return;
    if (e.key === 'Escape') { setTool(null); e.stopPropagation(); }
    else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) { strokes = []; redraw(); e.stopPropagation(); e.preventDefault(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { strokes.pop(); redraw(); e.preventDefault(); e.stopPropagation(); }
  }, true);

  function teardown() {
    clearInterval(tickTimer);
    cancelAnimationFrame(fadeRaf);
    removeEventListener('pointerdown', onDown, true);
    removeEventListener('pointermove', onMove, true);
    removeEventListener('resize', resize);
    host.remove();
    window.__nifaRec = false;
    chrome.runtime.onMessage.removeListener(onMsg);
  }

  function onMsg(msg, sender, sendResponse) {
    switch (msg?.type) {
      case 'rec:init':
        opts = { ...msg.options };
        fade = !!opts.inkFade;
        syncToggles();
        showCam(!!opts.webcam);
        applyState(msg.state);
        sendResponse({ ok: true });
        return false;
      case 'rec:state': applyState(msg.state); return false;
      case 'rec:countdown': countdown(msg.seconds); return false;
      case 'rec:end': teardown(); return false;
      default: return false;
    }
  }
  chrome.runtime.onMessage.addListener(onMsg);
  resize();
  setTool(null);
})();
