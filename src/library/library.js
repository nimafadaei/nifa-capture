import { getSettings, applyTheme, buildFilename, formatBytes, formatDuration } from '../lib/settings.js';
import { listCaptures, getCapture, deleteCapture } from '../lib/db.js';
import { icon, hydrateIcons } from '../shared/icons.js';

const $ = (s) => document.querySelector(s);
let items = [], filter = 'all', settings;

function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; setTimeout(() => { el.hidden = true; }, 1800); }
const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
const openItem = (it) => chrome.tabs.create({ url: chrome.runtime.getURL(it.type === 'video' ? `src/recorder/recorder.html?view=${encodeURIComponent(it.id)}` : `src/editor/editor.html?id=${encodeURIComponent(it.id)}`) });

async function download(it) {
  const rec = await getCapture(it.id);
  if (!rec?.blob) return;
  const ext = rec.type === 'video' ? ((rec.mime || rec.blob.type).includes('mp4') ? 'mp4' : 'webm') : 'png';
  const url = URL.createObjectURL(rec.blob);
  await chrome.downloads.download({ url, filename: buildFilename(settings.filenameTemplate, { url: rec.url, title: rec.title, ext, date: new Date(rec.createdAt) }), saveAs: settings.askWhereToSave }).catch(() => {});
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function render() {
  const q = $('#q').value.trim().toLowerCase();
  const list = items.filter((i) => (filter === 'all' || i.type === filter) && (!q || `${i.title} ${i.url}`.toLowerCase().includes(q)));
  $('#count').textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
  $('#empty').hidden = list.length > 0;
  const grid = $('#grid');
  grid.innerHTML = '';
  for (const it of list) {
    const card = document.createElement('article');
    card.className = 'card';
    const sub = it.type === 'video'
      ? `${formatDuration(it.duration || 0)} · ${formatBytes(it.size)}`
      : `${it.width || '?'}×${it.height || '?'} · ${formatBytes(it.size)}`;
    card.innerHTML = `
      <div class="thumb">${it.thumb ? `<img src="${it.thumb}" alt="" loading="lazy">` : ''}
        <span class="badge">${icon(it.type === 'video' ? 'video' : 'image')}${it.type === 'video' ? 'Video' : it.mode ? it.mode[0].toUpperCase() + it.mode.slice(1) : 'Image'}</span></div>
      <div class="meta"><b></b><small>${host(it.url) ? `${host(it.url)} · ` : ''}${new Date(it.createdAt).toLocaleString()}</small><small>${sub}</small></div>
      <div class="actions">
        <button class="btn ghost sm open">${icon(it.type === 'video' ? 'play' : 'edit')}${it.type === 'video' ? 'Play' : 'Edit'}</button>
        <button class="icon-btn dl" title="Download">${icon('download')}</button>
        <button class="icon-btn del" title="Delete">${icon('trash')}</button>
      </div>`;
    card.querySelector('.meta b').textContent = it.title || 'Untitled';
    card.querySelector('.thumb').addEventListener('click', () => openItem(it));
    card.querySelector('.open').addEventListener('click', () => openItem(it));
    card.querySelector('.dl').addEventListener('click', () => download(it));
    card.querySelector('.del').addEventListener('click', async () => {
      if (!confirm('Delete this item permanently?')) return;
      await deleteCapture(it.id);
      items = items.filter((x) => x.id !== it.id);
      render(); toast('Deleted');
    });
    grid.appendChild(card);
  }
}

(async () => {
  settings = await getSettings();
  applyTheme(settings.theme);
  hydrateIcons();
  items = await listCaptures(10000);
  document.querySelectorAll('#filter button').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.f;
    document.querySelectorAll('#filter button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  $('#q').addEventListener('input', render);
  render();
})();
