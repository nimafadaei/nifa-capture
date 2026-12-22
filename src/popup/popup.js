import { getSettings, setSettings, applyTheme } from '../lib/settings.js';
import { listCaptures } from '../lib/db.js';
import { hydrateIcons, initTooltips } from '../shared/icons.js';

const $ = (s) => document.querySelector(s);
let tab, settings, frozen = false;

const restricted = (url = '') => /^(chrome|edge|brave|about|chrome-extension|devtools|view-source):/i.test(url)
  || /^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i.test(url);

async function init() {
  settings = await getSettings();
  applyTheme(settings.theme);
  hydrateIcons();
  initTooltips($('#tip'));
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  try { $('#pageHost').textContent = new URL(tab.url).host || 'Screenshot & recorder'; } catch { /* ignore */ }
  const blocked = !tab || restricted(tab.url);
  $('#restricted').hidden = !blocked;
  document.querySelectorAll('[data-scriptable]').forEach((el) => {
    if (blocked) { el.disabled = true; el.classList.add('disabled'); }
  });
  $('#delaySel').value = String(settings.delaySeconds);

  // capture buttons
  document.querySelectorAll('.act').forEach((b) => b.addEventListener('click', async (e) => {
    if (e.target.tagName === 'SELECT') return;
    const mode = b.dataset.mode;
    const msg = { type: 'capture', mode, tabId: tab?.id };
    if (mode === 'delayed') msg.seconds = +$('#delaySel').value;
    await chrome.runtime.sendMessage(msg).catch(() => {});
    window.close();
  }));
  $('#delaySel').addEventListener('click', (e) => e.stopPropagation());
  $('#delaySel').addEventListener('change', () => setSettings({ delaySeconds: +$('#delaySel').value }));

  // freeze
  if (!blocked) {
    const r = await chrome.runtime.sendMessage({ type: 'nc:frozen-state', tabId: tab.id }).catch(() => null);
    frozen = !!r?.frozen;
  }
  renderFreeze();
  $('#freezeBtn').addEventListener('click', async () => {
    if (frozen) {
      await chrome.runtime.sendMessage({ type: 'freeze', tabId: tab.id, seconds: 0 });
      frozen = false; renderFreeze();
    } else {
      chrome.runtime.sendMessage({ type: 'freeze', tabId: tab.id, seconds: 3 });
      window.close();
    }
  });

  // recording
  const { recState } = await chrome.storage.session.get('recState').catch(() => ({}));
  let recording = !!recState?.recording;
  if (recording) { try { await chrome.tabs.get(recState.recorderTabId); } catch { recording = false; } }
  let src = settings.recSource;
  if (blocked && src === 'tab') src = 'window';
  const renderRec = () => {
    document.querySelectorAll('#srcChips button').forEach((b) => {
      b.classList.toggle('on', b.dataset.src === src);
      if (b.dataset.src === 'tab') b.disabled = blocked;
    });
    $('#micTgl').classList.toggle('off', !settings.recMic);
    $('#micTgl').innerHTML = `<span class="i" data-icon="${settings.recMic ? 'mic' : 'micoff'}"></span>`;
    $('#sysTgl').classList.toggle('off', !settings.recSystemAudio);
    $('#sysTgl').innerHTML = `<span class="i" data-icon="${settings.recSystemAudio ? 'speaker' : 'speakeroff'}"></span>`;
    $('#micTgl').dataset.tip = settings.recMic ? 'Microphone: on' : 'Microphone: off';
    $('#sysTgl').dataset.tip = settings.recSystemAudio ? 'System / tab audio: on' : 'System / tab audio: off';
    hydrateIcons();
    $('#recIdle').hidden = recording;
    $('#recBtn').classList.toggle('live', recording);
    $('#recLabel').textContent = recording ? 'Stop recording' : 'Start recording';
  };
  renderRec();
  document.querySelectorAll('#srcChips button').forEach((b) => b.addEventListener('click', () => { src = b.dataset.src; settings.recSource = src; setSettings({ recSource: src }); renderRec(); }));
  $('#micTgl').addEventListener('click', () => { settings.recMic = !settings.recMic; setSettings({ recMic: settings.recMic }); renderRec(); });
  $('#sysTgl').addEventListener('click', () => { settings.recSystemAudio = !settings.recSystemAudio; setSettings({ recSystemAudio: settings.recSystemAudio }); renderRec(); });
  $('#recBtn').addEventListener('click', async () => {
    if (recording) chrome.runtime.sendMessage({ type: 'rec:command', command: 'stop' });
    else await chrome.runtime.sendMessage({ type: 'record', tabId: tab?.id });
    window.close();
  });

  // nav
  $('#settingsBtn').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
  const openLib = (e) => { e?.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('src/library/library.html') }); window.close(); };
  $('#libraryBtn').addEventListener('click', openLib);
  $('#seeAll').addEventListener('click', openLib);

  // recent
  try {
    const items = await listCaptures(4);
    if (items.length) {
      $('#recentSec').hidden = false;
      $('#thumbs').innerHTML = '';
      for (const it of items) {
        const b = document.createElement('button');
        b.title = it.title || '';
        b.innerHTML = `${it.thumb ? `<img src="${it.thumb}" alt="">` : ''}${it.type === 'video' ? '<span class="vid">VIDEO</span>' : ''}`;
        b.addEventListener('click', () => {
          const url = it.type === 'video' ? `src/recorder/recorder.html?view=${encodeURIComponent(it.id)}` : `src/editor/editor.html?id=${encodeURIComponent(it.id)}`;
          chrome.tabs.create({ url: chrome.runtime.getURL(url) });
          window.close();
        });
        $('#thumbs').appendChild(b);
      }
    }
  } catch { /* ignore */ }
}

function renderFreeze() {
  $('#freezeCard').classList.toggle('on', frozen);
  $('#freezeTitle').textContent = frozen ? 'Hover state is frozen' : 'Keep hover menus open';
  $('#freezeSub').textContent = frozen ? 'Menus stay open — take your screenshot now' : 'Freezes dropdowns & hover states so they stay in the shot';
  $('#freezeBtn').textContent = frozen ? 'Unfreeze' : 'Freeze in 3s';
}

init();
