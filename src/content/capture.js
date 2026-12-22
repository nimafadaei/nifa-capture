// Nifa Capture — page-side capture helper (injected on demand).
// Area selection, element picker, full-page scroll orchestration, hover freezing, countdown & toasts.
(() => {
  if (window.__nifaCapture) return;
  window.__nifaCapture = true;

  const HOST_ATTR = 'data-nifa-capture-ui';
  const hosts = new Set();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});

  // ---------------------------------------------------------------- UI host helpers
  const BASE_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: Inter, "Segoe UI", system-ui, -apple-system, Tahoma, sans-serif; }
    .btn { display:inline-flex; align-items:center; gap:6px; height:34px; padding:0 12px; border-radius:9px; border:0;
      background:rgba(255,255,255,.08); color:#f4f4f8; font-size:13px; font-weight:600; cursor:pointer; white-space:nowrap; }
    .btn:hover { background:rgba(255,255,255,.16); }
    .btn.primary { background:linear-gradient(135deg,#7c3aed,#2563eb); color:#fff; }
    .btn.primary:hover { filter:brightness(1.1); }
    .btn svg { width:16px; height:16px; }
    kbd { font:11px/1 ui-monospace,Consolas,monospace; background:rgba(255,255,255,.14); border-radius:4px; padding:2px 5px; }
  `;

  function makeHost(z = 2147483646) {
    const host = document.createElement('nifa-capture-ui');
    host.setAttribute(HOST_ATTR, '');
    host.style.cssText = `all:initial;position:fixed;inset:0;z-index:${z};pointer-events:none;`;
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = BASE_CSS;
    root.appendChild(style);
    document.documentElement.appendChild(host);
    hosts.add(host);
    return { host, root, remove() { host.remove(); hosts.delete(host); } };
  }

  const isOurs = (el) => el && (hosts.has(el) || (el.closest && el.closest(`[${HOST_ATTR}]`)));

  function hideAllUi(hide) {
    for (const h of hosts) h.style.visibility = hide ? 'hidden' : 'visible';
  }

  const ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    screen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8"/></svg>'
  };

  // ---------------------------------------------------------------- toast
  let toastUi = null, toastTimer = 0;
  function toast(text, ms = 2600) {
    if (!toastUi) {
      toastUi = makeHost(2147483647);
      const s = document.createElement('style');
      s.textContent = `.t{position:fixed;left:50%;top:18px;transform:translateX(-50%);background:rgba(17,17,27,.94);color:#fff;
        padding:10px 16px;border-radius:12px;font-size:13px;font-weight:500;box-shadow:0 10px 30px rgba(0,0,0,.35);
        border:1px solid rgba(255,255,255,.1);max-width:80vw;text-align:center;backdrop-filter:blur(8px);transition:opacity .2s}`;
      toastUi.root.appendChild(s);
      const d = document.createElement('div'); d.className = 't'; toastUi.root.appendChild(d);
    }
    const el = toastUi.root.querySelector('.t');
    el.innerHTML = text; el.style.opacity = '1';
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => { el.style.opacity = '0'; }, ms);
  }

  // ---------------------------------------------------------------- countdown
  async function countdown(seconds, label = 'Capturing in') {
    const ui = makeHost(2147483647);
    const s = document.createElement('style');
    s.textContent = `.c{position:fixed;right:22px;top:22px;display:flex;align-items:center;gap:12px;background:rgba(17,17,27,.92);
      color:#fff;padding:10px 16px 10px 12px;border-radius:16px;box-shadow:0 12px 30px rgba(0,0,0,.35);font-size:13px}
      .n{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font-size:20px;font-weight:800;
      background:linear-gradient(135deg,#7c3aed,#2563eb)}`;
    ui.root.appendChild(s);
    const box = document.createElement('div'); box.className = 'c';
    box.innerHTML = `<div class="n"></div><div>${label}…<br><span style="opacity:.7;font-size:12px">Hover menus now if you need them open</span></div>`;
    ui.root.appendChild(box);
    for (let i = seconds; i > 0; i--) { box.querySelector('.n').textContent = i; await sleep(1000); }
    ui.remove();
    await raf2();
  }

  // ---------------------------------------------------------------- area selection
  function selectArea() {
    const ui = makeHost();
    ui.host.style.pointerEvents = 'auto';
    const css = document.createElement('style');
    css.textContent = `
      .layer{position:fixed;inset:0;cursor:crosshair;}
      .mask{position:fixed;background:rgba(10,10,20,.45);pointer-events:none}
      .sel{position:fixed;outline:1.5px solid #fff;box-shadow:0 0 0 1px rgba(124,58,237,.9),0 0 0 9999px rgba(10,10,20,.45);cursor:move;display:none}
      .sel.grid::before,.sel.grid::after{content:"";position:absolute;inset:0;pointer-events:none;
        background:linear-gradient(to right,transparent 33.2%,rgba(255,255,255,.35) 33.3%,transparent 33.5%,transparent 66.5%,rgba(255,255,255,.35) 66.6%,transparent 66.8%)}
      .sel.grid::after{background:linear-gradient(to bottom,transparent 33.2%,rgba(255,255,255,.35) 33.3%,transparent 33.5%,transparent 66.5%,rgba(255,255,255,.35) 66.6%,transparent 66.8%)}
      .h{position:absolute;width:11px;height:11px;background:#fff;border:2px solid #7c3aed;border-radius:3px;margin:-5.5px 0 0 -5.5px}
      .size{position:absolute;left:0;top:-30px;background:#7c3aed;color:#fff;font:600 12px/1 ui-monospace,Consolas,monospace;padding:6px 8px;border-radius:6px;white-space:nowrap}
      .bar{position:fixed;display:none;gap:6px;padding:6px;background:rgba(17,17,27,.94);border-radius:12px;box-shadow:0 12px 30px rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.08)}
      .hint{position:fixed;left:50%;top:16px;transform:translateX(-50%);background:rgba(17,17,27,.9);color:#fff;padding:9px 14px;border-radius:10px;font-size:12.5px;pointer-events:none;white-space:nowrap}
      .cross{position:fixed;pointer-events:none;background:rgba(255,255,255,.55)}
      .coords{position:fixed;pointer-events:none;background:rgba(17,17,27,.85);color:#fff;font:11px/1 ui-monospace,Consolas,monospace;padding:4px 6px;border-radius:4px}
    `;
    ui.root.appendChild(css);
    const layer = document.createElement('div'); layer.className = 'layer';
    const full = document.createElement('div'); full.className = 'mask'; full.style.inset = '0';
    const sel = document.createElement('div'); sel.className = 'sel grid';
    const size = document.createElement('div'); size.className = 'size'; sel.appendChild(size);
    const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((d) => {
      const h = document.createElement('div'); h.className = 'h'; h.dataset.dir = d; h.style.cursor = `${d}-resize`; sel.appendChild(h); return h;
    });
    const bar = document.createElement('div'); bar.className = 'bar';
    bar.innerHTML = `
      <button class="btn primary" data-act="capture">${ICON.check} Capture</button>
      <button class="btn" data-act="visible" title="Capture the whole visible area instead">${ICON.screen} Visible</button>
      <button class="btn" data-act="full" title="Capture the full page instead">${ICON.page} Full page</button>
      <button class="btn" data-act="cancel" title="Esc">${ICON.x}</button>`;
    const hint = document.createElement('div'); hint.className = 'hint';
    hint.innerHTML = 'Drag to select an area &nbsp;·&nbsp; drag near the edge to auto-scroll &nbsp;·&nbsp; <kbd>Enter</kbd> capture &nbsp;·&nbsp; <kbd>Esc</kbd> cancel';
    const cx = document.createElement('div'); cx.className = 'cross'; cx.style.cssText += 'top:0;bottom:0;width:1px';
    const cy = document.createElement('div'); cy.className = 'cross'; cy.style.cssText += 'left:0;right:0;height:1px';
    const coords = document.createElement('div'); coords.className = 'coords';
    ui.root.append(layer, full, sel, bar, hint, cx, cy, coords);

    // selection in document coordinates
    let r = null, drag = null, lastMouse = { x: 0, y: 0 }, scrollTimer = 0;
    const sx = () => window.scrollX, sy = () => window.scrollY;

    function render() {
      if (!r || r.w < 1 || r.h < 1) { sel.style.display = 'none'; full.style.display = 'block'; bar.style.display = 'none'; return; }
      full.style.display = 'none';
      const x = r.x - sx(), y = r.y - sy();
      Object.assign(sel.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${r.w}px`, height: `${r.h}px` });
      size.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
      size.style.top = y < 34 ? '6px' : '-30px';
      size.style.left = y < 34 ? '6px' : '0';
      const pos = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] };
      for (const h of handles) { const [px, py] = pos[h.dataset.dir]; h.style.left = `${px}%`; h.style.top = `${py}%`; }
      if (!drag) {
        bar.style.display = 'flex';
        const bw = bar.offsetWidth || 380, bh = bar.offsetHeight || 46;
        let bx = Math.min(Math.max(8, x + r.w - bw), innerWidth - bw - 8);
        let by = y + r.h + 10;
        if (by + bh > innerHeight - 8) by = Math.max(8, y - bh - 10);
        if (by < 8 || (y - bh - 10 < 8 && y + r.h + bh + 10 > innerHeight)) by = Math.min(innerHeight - bh - 8, y + r.h - bh - 8);
        bar.style.left = `${bx}px`; bar.style.top = `${by}px`;
      } else bar.style.display = 'none';
    }

    function docPoint(e) { return { x: e.clientX + sx(), y: e.clientY + sy() }; }

    function autoScroll() {
      cancelAnimationFrame(scrollTimer);
      if (!drag) return;
      const edge = 40, m = lastMouse;
      let dy = 0, dx = 0;
      if (m.y > innerHeight - edge) dy = Math.ceil((m.y - (innerHeight - edge)) / 2);
      else if (m.y < edge) dy = -Math.ceil((edge - m.y) / 2);
      if (m.x > innerWidth - edge) dx = Math.ceil((m.x - (innerWidth - edge)) / 2);
      else if (m.x < edge) dx = -Math.ceil((edge - m.x) / 2);
      if (dx || dy) {
        window.scrollBy(dx, dy);
        update({ clientX: m.x, clientY: m.y });
      }
      scrollTimer = requestAnimationFrame(autoScroll);
    }

    function update(e) {
      const p = docPoint(e);
      if (!drag) return;
      if (drag.mode === 'new') {
        r = { x: Math.min(p.x, drag.ox), y: Math.min(p.y, drag.oy), w: Math.abs(p.x - drag.ox), h: Math.abs(p.y - drag.oy) };
        if (e.shiftKey) { const s = Math.max(r.w, r.h); r.w = r.h = s; if (p.x < drag.ox) r.x = drag.ox - s; if (p.y < drag.oy) r.y = drag.oy - s; }
      } else if (drag.mode === 'move') {
        r = { ...drag.r, x: drag.r.x + p.x - drag.ox, y: drag.r.y + p.y - drag.oy };
      } else {
        const d = drag.mode; let { x, y, w, h } = drag.r;
        const ddx = p.x - drag.ox, ddy = p.y - drag.oy;
        if (d.includes('e')) w += ddx;
        if (d.includes('s')) h += ddy;
        if (d.includes('w')) { x += ddx; w -= ddx; }
        if (d.includes('n')) { y += ddy; h -= ddy; }
        if (w < 0) { x += w; w = -w; }
        if (h < 0) { y += h; h = -h; }
        r = { x, y, w, h };
      }
      render();
    }

    function onMove(e) {
      lastMouse = { x: e.clientX, y: e.clientY };
      cx.style.left = `${e.clientX}px`; cy.style.top = `${e.clientY}px`;
      const showCross = !r || drag?.mode === 'new';
      cx.style.display = cy.style.display = showCross ? 'block' : 'none';
      coords.style.display = showCross ? 'block' : 'none';
      coords.textContent = `${Math.round(e.clientX + sx())}, ${Math.round(e.clientY + sy())}`;
      coords.style.left = `${Math.min(e.clientX + 14, innerWidth - 90)}px`;
      coords.style.top = `${Math.min(e.clientY + 14, innerHeight - 24)}px`;
      update(e);
    }

    function onDown(e) {
      if (e.button !== 0) return;
      const t = e.composedPath()[0];
      if (bar.contains(t)) return;
      e.preventDefault();
      const p = docPoint(e);
      if (t.classList?.contains('h')) drag = { mode: t.dataset.dir, ox: p.x, oy: p.y, r: { ...r } };
      else if (t === sel && r) drag = { mode: 'move', ox: p.x, oy: p.y, r: { ...r } };
      else { drag = { mode: 'new', ox: p.x, oy: p.y }; r = { x: p.x, y: p.y, w: 0, h: 0 }; }
      hint.style.display = 'none';
      autoScroll();
      render();
    }

    function onUp() {
      if (!drag) return;
      drag = null; cancelAnimationFrame(scrollTimer);
      if (r && (r.w < 4 || r.h < 4)) r = null;
      render();
    }

    return new Promise((resolve) => {
      function finish(result) {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('mouseup', onUp, true);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('scroll', render, true);
        window.removeEventListener('resize', render);
        cancelAnimationFrame(scrollTimer);
        ui.remove();
        resolve(result);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); return; }
        if (e.key === 'Enter' && r) { e.preventDefault(); e.stopPropagation(); finish({ action: 'capture', rect: r }); return; }
        if (r && e.key.startsWith('Arrow')) {
          e.preventDefault(); e.stopPropagation();
          const step = e.shiftKey ? 10 : 1;
          const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
          if (e.altKey) { r.w = Math.max(4, r.w + k[0]); r.h = Math.max(4, r.h + k[1]); } else { r.x += k[0]; r.y += k[1]; }
          render();
        }
      }
      ui.root.addEventListener('mousedown', onDown, true);
      sel.addEventListener('dblclick', () => r && finish({ action: 'capture', rect: r }));
      bar.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (!act) return;
        if (act === 'cancel') finish(null);
        else finish({ action: act, rect: r });
      });
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('scroll', render, true);
      window.addEventListener('resize', render);
      render();
    });
  }

  // ---------------------------------------------------------------- element picker
  function pickElement() {
    const ui = makeHost();
    const css = document.createElement('style');
    css.textContent = `
      .box{position:fixed;border:2px solid #7c3aed;background:rgba(124,58,237,.12);border-radius:3px;pointer-events:none;transition:all .06s}
      .lbl{position:fixed;background:#7c3aed;color:#fff;font:600 11.5px/1.2 ui-monospace,Consolas,monospace;padding:5px 7px;border-radius:5px;pointer-events:none;white-space:nowrap;max-width:70vw;overflow:hidden;text-overflow:ellipsis}
      .hint{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:rgba(17,17,27,.92);color:#fff;padding:9px 14px;border-radius:10px;font-size:12.5px;pointer-events:none;white-space:nowrap}`;
    ui.root.appendChild(css);
    const box = document.createElement('div'); box.className = 'box';
    const lbl = document.createElement('div'); lbl.className = 'lbl';
    const hint = document.createElement('div'); hint.className = 'hint';
    hint.innerHTML = 'Click an element to capture &nbsp;·&nbsp; <kbd>↑</kbd> parent &nbsp;<kbd>↓</kbd> child &nbsp;·&nbsp; <kbd>Enter</kbd> capture &nbsp;·&nbsp; <kbd>Esc</kbd> cancel';
    ui.root.append(box, lbl, hint);

    let current = null; const stack = [];
    function describe(el) {
      let s = el.tagName.toLowerCase();
      if (el.id) s += `#${el.id}`;
      const cls = [...el.classList].slice(0, 2).join('.');
      if (cls) s += `.${cls}`;
      const r = el.getBoundingClientRect();
      return `${s}  ${Math.round(r.width)} × ${Math.round(r.height)}`;
    }
    function show(el) {
      current = el;
      if (!el) { box.style.display = lbl.style.display = 'none'; return; }
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      lbl.style.display = 'block';
      lbl.textContent = describe(el);
      lbl.style.left = `${Math.max(4, Math.min(r.left, innerWidth - 260))}px`;
      lbl.style.top = `${r.top > 28 ? r.top - 26 : Math.min(innerHeight - 26, r.bottom + 4)}px`;
    }
    return new Promise((resolve) => {
      const block = (e) => { if (!isOurs(e.target)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); } };
      function finish(res) {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('click', onClick, true);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('scroll', onScroll, true);
        for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu']) window.removeEventListener(t, block, true);
        ui.remove();
        resolve(res);
      }
      function onMove(e) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (el && !isOurs(el) && el !== current) { stack.length = 0; show(el); }
      }
      function rectOf(el) {
        const r = el.getBoundingClientRect();
        return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
      }
      function onClick(e) { if (isOurs(e.target)) return; block(e); if (current) finish({ action: 'capture', rect: rectOf(current) }); }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
        else if (e.key === 'Enter' && current) { e.preventDefault(); e.stopPropagation(); finish({ action: 'capture', rect: rectOf(current) }); }
        else if (e.key === 'ArrowUp' && current?.parentElement && current.parentElement !== document.documentElement) { e.preventDefault(); stack.push(current); show(current.parentElement); }
        else if (e.key === 'ArrowDown' && stack.length) { e.preventDefault(); show(stack.pop()); }
      }
      const onScroll = () => show(current);
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('scroll', onScroll, true);
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu']) window.addEventListener(t, block, true);
    });
  }

  // ---------------------------------------------------------------- full page / region scroll capture
  let session = null;

  function findInnerScroller() {
    let best = null, bestArea = 0;
    const all = document.body ? document.body.getElementsByTagName('*') : [];
    const limit = Math.min(all.length, 8000);
    for (let i = 0; i < limit; i++) {
      const el = all[i];
      if (el.scrollHeight <= el.clientHeight + 4 || el.clientHeight < 120) continue;
      const cs = getComputedStyle(el);
      if (!/(auto|scroll|overlay)/.test(cs.overflowY)) continue;
      const area = el.clientWidth * el.clientHeight;
      if (area > bestArea) { best = el; bestArea = area; }
    }
    return bestArea > innerWidth * innerHeight * 0.3 ? best : null;
  }

  async function preloadLazy(scroller, isDoc, maxH) {
    const start = performance.now();
    const vh = isDoc ? innerHeight : scroller.clientHeight;
    const total = () => Math.min(isDoc ? document.documentElement.scrollHeight : scroller.scrollHeight, maxH);
    for (let y = 0; y < total() && performance.now() - start < 6000; y += vh * 0.9) {
      if (isDoc) window.scrollTo(0, y); else scroller.scrollTop = y;
      await sleep(90);
    }
    // eager-load anything still marked lazy
    document.querySelectorAll('img[loading="lazy"]').forEach((img) => { img.loading = 'eager'; });
    if (isDoc) window.scrollTo(0, 0); else scroller.scrollTop = 0;
    await sleep(350);
  }

  function collectFixed() {
    const out = [];
    const all = document.body ? document.body.getElementsByTagName('*') : [];
    const limit = Math.min(all.length, 12000);
    for (let i = 0; i < limit; i++) {
      const el = all[i];
      if (isOurs(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      if (cs.display === 'none') continue;
      const r = el.getBoundingClientRect();
      out.push({
        el, pos: cs.position,
        bg: r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9,
        bottom: r.top > innerHeight / 2,
        vis: el.style.getPropertyValue('visibility'), visPrio: el.style.getPropertyPriority('visibility'),
        position: el.style.getPropertyValue('position'), posPrio: el.style.getPropertyPriority('position'),
        top: el.style.getPropertyValue('top'), topPrio: el.style.getPropertyPriority('top')
      });
    }
    return out;
  }

  async function prepare(opts) {
    const { region, settings, engine } = opts;
    const de = document.documentElement;
    const st = {
      scrollX, scrollY, style: null, fixed: [], scroller: null, isDoc: true, innerScrollTop: 0,
      htmlStyle: de.getAttribute('style'), behavior: de.style.scrollBehavior
    };
    session = st;
    hideAllUi(true);

    const style = document.createElement('style');
    style.setAttribute(HOST_ATTR, '');
    let css = 'html,body{scroll-behavior:auto!important}';
    if (settings.hideScrollbars) css += 'html{scrollbar-width:none!important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}';
    if (settings.pauseAnimations) css += '*,*::before,*::after{animation-play-state:paused!important;transition:none!important;caret-color:transparent!important}';
    style.textContent = css;
    (document.head || de).appendChild(style);
    st.style = style;
    await raf2();

    const maxH = settings.maxPageHeight || 30000;
    let scroller = de, isDoc = true;
    const docScrollable = Math.max(de.scrollHeight, document.body?.scrollHeight || 0) > innerHeight + 2;
    if (!region && settings.captureInnerScroll && !docScrollable) {
      const inner = findInnerScroller();
      if (inner) { scroller = inner; isDoc = false; st.innerScrollTop = inner.scrollTop; }
    }
    st.scroller = scroller; st.isDoc = isDoc;

    // Area fully visible right now? Capture in place without scrolling (keeps hover menus intact).
    if (region) {
      const vx = region.x - scrollX, vy = region.y - scrollY;
      if (vx >= -1 && vy >= -1 && vx + region.w <= innerWidth + 1 && vy + region.h <= innerHeight + 1) {
        return {
          area: { left: 0, top: 0, width: innerWidth, height: innerHeight },
          target: { ...region }, positions: [{ x: scrollX, y: scrollY }], inPlace: true, dpr: devicePixelRatio
        };
      }
    }

    if (!region && settings.preloadLazy && engine !== 'none') await preloadLazy(scroller, isDoc, maxH);

    let area, totalW, totalH;
    if (isDoc) {
      area = { left: 0, top: 0, width: de.clientWidth || innerWidth, height: innerHeight };
      totalW = Math.max(de.scrollWidth, document.body?.scrollWidth || 0, area.width);
      totalH = Math.max(de.scrollHeight, document.body?.scrollHeight || 0);
      // don't scroll sideways just because of a few overflowing pixels
      if (totalW - area.width < 24) totalW = area.width;
    } else {
      const r = scroller.getBoundingClientRect();
      area = { left: r.left + scroller.clientLeft, top: r.top + scroller.clientTop, width: scroller.clientWidth, height: scroller.clientHeight };
      totalW = Math.max(scroller.scrollWidth, area.width);
      totalH = scroller.scrollHeight;
      if (totalW - area.width < 24) totalW = area.width;
    }

    const target = region ? { ...region } : { x: 0, y: 0, w: totalW, h: Math.min(totalH, maxH) };
    if (engine === 'devtools') {
      return { area, target, positions: [], isDoc, dpr: devicePixelRatio, viewport: { w: innerWidth, h: innerHeight } };
    }

    // Grid of scroll positions covering the target
    const positions = [];
    const stepY = Math.max(50, area.height), stepX = Math.max(50, area.width);
    for (let y = target.y; y < target.y + target.h - 0.5; y += stepY) {
      for (let x = target.x; x < target.x + target.w - 0.5; x += stepX) {
        positions.push({ x: Math.max(0, Math.min(x, totalW - area.width)), y: Math.max(0, Math.min(y, totalH - area.height)) });
      }
      if (positions.length > 600) break;
    }

    if (isDoc && settings.hideFixed && positions.length > 1) {
      st.fixed = collectFixed();
      // sticky -> relative so it renders once in its natural place
      for (const f of st.fixed) {
        if (f.pos === 'sticky') { f.el.style.setProperty('position', 'relative', 'important'); f.el.style.setProperty('top', 'auto', 'important'); }
      }
    }
    return { area, target, positions, isDoc, dpr: devicePixelRatio };
  }

  async function scrollToStep({ x, y, index, count, delay }) {
    const st = session;
    if (!st) return null;
    if (st.isDoc) window.scrollTo(x, y);
    else { st.scroller.scrollLeft = x; st.scroller.scrollTop = y; }
    // fixed elements: show top-anchored on the first frame, bottom-anchored on the last frame
    for (const f of st.fixed) {
      if (f.pos !== 'fixed' || f.bg) continue;
      const show = (index === 0 && !f.bottom) || (index === count - 1 && f.bottom) || count === 1;
      if (show) {
        if (f.vis) f.el.style.setProperty('visibility', f.vis, f.visPrio); else f.el.style.removeProperty('visibility');
      } else f.el.style.setProperty('visibility', 'hidden', 'important');
    }
    hideAllUi(true);
    await raf2();
    await sleep(delay ?? 300);
    await raf2();
    const ax = st.isDoc ? window.scrollX : st.scroller.scrollLeft;
    const ay = st.isDoc ? window.scrollY : st.scroller.scrollTop;
    return { x: ax, y: ay, vw: innerWidth, vh: innerHeight };
  }

  function restore() {
    const st = session;
    if (!st) { hideAllUi(false); return; }
    for (const f of st.fixed) {
      if (f.vis) f.el.style.setProperty('visibility', f.vis, f.visPrio); else f.el.style.removeProperty('visibility');
      if (f.pos === 'sticky') {
        if (f.position) f.el.style.setProperty('position', f.position, f.posPrio); else f.el.style.removeProperty('position');
        if (f.top) f.el.style.setProperty('top', f.top, f.topPrio); else f.el.style.removeProperty('top');
      }
    }
    st.style?.remove();
    if (!st.isDoc && st.scroller) st.scroller.scrollTop = st.innerScrollTop;
    window.scrollTo(st.scrollX, st.scrollY);
    session = null;
    hideAllUi(false);
  }

  // ---------------------------------------------------------------- hover freeze
  let frozen = null;
  const BLOCKED = ['mouseout', 'mouseleave', 'pointerout', 'pointerleave', 'mouseover', 'mouseenter', 'pointerover', 'pointerenter',
    'mousemove', 'pointermove', 'blur', 'focusout', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick',
    'contextmenu', 'wheel', 'touchstart', 'touchend'];
  const PIN_PROPS = ['display', 'visibility', 'opacity', 'transform', 'max-height', 'max-width', 'height', 'width', 'clip-path',
    'top', 'left', 'right', 'bottom', 'color', 'background-color', 'border-color', 'box-shadow', 'text-decoration', 'z-index', 'overflow'];

  function* walkRules(rules) {
    for (const r of rules) {
      if (r.cssRules && !(r instanceof CSSStyleRule)) yield* walkRules(r.cssRules);
      else yield r;
    }
  }

  function hoverRulesFrom(sheet, out) {
    let rules;
    try { rules = sheet.cssRules; } catch { return false; }
    for (const rule of walkRules(rules)) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover')) {
        const sel = rule.selectorText.replace(/:hover/g, '[data-nifa-hover]');
        out.push(`${sel}{${rule.style.cssText}}`);
      }
    }
    return true;
  }

  async function freeze() {
    if (frozen) return unfreeze();
    const hovered = [...document.querySelectorAll(':hover')];
    const stop = (e) => { if (!isOurs(e.target)) { e.stopImmediatePropagation(); if (e.type !== 'wheel' && e.cancelable && e.type !== 'mousemove') e.preventDefault(); } };
    BLOCKED.forEach((t) => window.addEventListener(t, stop, true));
    document.addEventListener('visibilitychange', stop, true);

    hovered.forEach((el) => el.setAttribute('data-nifa-hover', ''));

    // 1) clone :hover rules so CSS-only menus stay open
    const css = [];
    const blocked = [];
    for (const sheet of document.styleSheets) if (!hoverRulesFrom(sheet, css) && sheet.href) blocked.push(sheet.href);
    for (const root of [document, ...hovered.map((el) => el.shadowRoot).filter(Boolean)]) {
      for (const sheet of root.adoptedStyleSheets || []) hoverRulesFrom(sheet, css);
    }
    if (blocked.length) {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'nc:fetch-css', urls: blocked.slice(0, 30) });
        for (const text of res?.texts || []) {
          if (!text) continue;
          try { const s = new CSSStyleSheet(); s.replaceSync(text); hoverRulesFrom(s, css); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    }
    const style = document.createElement('style');
    style.setAttribute(HOST_ATTR, '');
    style.textContent = css.join('\n');
    (document.head || document.documentElement).appendChild(style);

    // 2) pin computed styles of hovered elements and visible popups inside them (JS-driven menus)
    const pinned = new Map();
    const pin = (el) => {
      if (pinned.has(el) || pinned.size > 3000) return;
      const cs = getComputedStyle(el);
      pinned.set(el, el.getAttribute('style'));
      for (const p of PIN_PROPS) el.style.setProperty(p, cs.getPropertyValue(p), 'important');
      el.style.setProperty('transition', 'none', 'important');
      el.style.setProperty('animation', 'none', 'important');
    };
    const deep = hovered.filter((el) => el !== document.documentElement && el !== document.body);
    for (const el of deep) {
      pin(el);
      for (const d of el.querySelectorAll('*')) {
        const cs = getComputedStyle(d);
        if ((cs.position === 'absolute' || cs.position === 'fixed') && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0) {
          pin(d);
          d.querySelectorAll('*').forEach(pin);
        }
      }
    }
    // also pin popups attached elsewhere that look open (aria-expanded targets / role=menu)
    document.querySelectorAll('[role="menu"],[role="listbox"],[role="tooltip"],[data-state="open"],[aria-expanded="true"]').forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.display !== 'none' && cs.visibility !== 'hidden') pin(el);
    });

    const badge = makeHost(2147483645);
    const b = document.createElement('div');
    b.style.cssText = 'position:fixed;left:16px;bottom:16px;background:rgba(17,17,27,.92);color:#fff;padding:9px 13px;border-radius:12px;font-size:12.5px;box-shadow:0 10px 26px rgba(0,0,0,.35);display:flex;gap:8px;align-items:center;pointer-events:auto;cursor:pointer';
    b.innerHTML = '<span style="width:8px;height:8px;border-radius:50%;background:#22d3ee;box-shadow:0 0 0 4px rgba(34,211,238,.25)"></span> Hover state frozen — open the extension to capture · <kbd>Alt+Shift+H</kbd> or click to release';
    b.addEventListener('click', () => unfreeze());
    badge.root.appendChild(b);

    frozen = { stop, style, pinned, hovered, badge };
    return { frozen: true, count: hovered.length };
  }

  function unfreeze() {
    if (!frozen) return { frozen: false };
    BLOCKED.forEach((t) => window.removeEventListener(t, frozen.stop, true));
    document.removeEventListener('visibilitychange', frozen.stop, true);
    frozen.style.remove();
    for (const [el, prev] of frozen.pinned) { if (prev === null) el.removeAttribute('style'); else el.setAttribute('style', prev); }
    frozen.hovered.forEach((el) => el.removeAttribute('data-nifa-hover'));
    frozen.badge.remove();
    frozen = null;
    return { frozen: false };
  }

  async function armFreeze(seconds) {
    if (frozen) return unfreeze();
    if (seconds > 0) {
      const ui = makeHost(2147483647);
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;right:20px;top:20px;background:rgba(17,17,27,.92);color:#fff;padding:12px 16px;border-radius:14px;font-size:13px;box-shadow:0 12px 30px rgba(0,0,0,.35);pointer-events:none';
      ui.root.appendChild(d);
      for (let i = seconds; i > 0; i--) { d.innerHTML = `Hover the menu you want to keep open…<br><b style="font-size:18px">Freezing in ${i}</b>`; await sleep(1000); }
      ui.remove();
    }
    const r = await freeze();
    toast('Hover state frozen ✓ — now open Nifa Capture and take your screenshot', 3200);
    return r;
  }

  // ---------------------------------------------------------------- messaging
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const reply = (p) => { Promise.resolve(p).then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) })); return true; };
    switch (msg?.type) {
      case 'nc:ping': sendResponse({ ok: true, frozen: !!frozen }); return false;
      case 'nc:select-area':
        selectArea().then((res) => send({ type: 'nc:region-chosen', result: res, mode: 'area' }));
        sendResponse({ ok: true }); return false;
      case 'nc:pick-element':
        pickElement().then((res) => send({ type: 'nc:region-chosen', result: res, mode: 'element' }));
        sendResponse({ ok: true }); return false;
      case 'nc:prepare': return reply(prepare(msg));
      case 'nc:scroll-to': return reply(scrollToStep(msg));
      case 'nc:restore': restore(); sendResponse({ ok: true }); return false;
      case 'nc:countdown': return reply(countdown(msg.seconds, msg.label).then(() => ({ ok: true })));
      case 'nc:toast': toast(msg.text, msg.ms); sendResponse({ ok: true }); return false;
      case 'nc:hide-ui': {
        hideAllUi(msg.hide);
        if (msg.hide && msg.scrollbars && !session && !document.getElementById('nifa-noscroll')) {
          const s = document.createElement('style'); s.id = 'nifa-noscroll'; s.setAttribute(HOST_ATTR, '');
          s.textContent = 'html{scrollbar-width:none!important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}';
          (document.head || document.documentElement).appendChild(s);
        } else if (!msg.hide) document.getElementById('nifa-noscroll')?.remove();
        return reply(raf2().then(() => ({ ok: true })));
      }
      case 'nc:freeze': return reply(msg.seconds ? armFreeze(msg.seconds) : freeze().then((r) => { if (r?.frozen) toast('Hover state frozen ✓', 1800); return r; }));
      case 'nc:unfreeze': sendResponse(unfreeze()); return false;
      case 'nc:page-info':
        sendResponse({ dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, sx: scrollX, sy: scrollY, frozen: !!frozen });
        return false;
      default: return false;
    }
  });
})();
