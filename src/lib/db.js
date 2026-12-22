// Tiny IndexedDB wrapper for captures (images + videos). Works in the service worker and in pages.

const DB_NAME = 'nifa-capture';
const STORE = 'captures';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const s = req.result.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store, (r) => { result = r; })).catch(reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function putCapture(rec) {
  if (!rec.id) rec.id = newId();
  if (!rec.createdAt) rec.createdAt = Date.now();
  await tx('readwrite', (s) => s.put(rec));
  return rec.id;
}

export function getCapture(id) {
  return tx('readonly', (s, done) => reqP(s.get(id)).then(done));
}

export function deleteCapture(id) {
  return tx('readwrite', (s) => s.delete(id));
}

export function clearCaptures() {
  return tx('readwrite', (s) => s.clear());
}

/**
 * Lists library captures newest first, without the heavy blobs.
 * With `temp`, lists only the working copies made while the library is off.
 */
export function listCaptures(limit = 500, { temp = false } = {}) {
  return tx('readonly', (s, done) => new Promise((resolve) => {
    const out = [];
    const cur = s.index('createdAt').openCursor(null, 'prev');
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c || out.length >= limit) { done(out); resolve(); return; }
      if (!!c.value.temp !== temp) { c.continue(); return; }
      const { blob, ...meta } = c.value;
      meta.size = blob ? blob.size : meta.size;
      out.push(meta);
      c.continue();
    };
  }));
}

/** Keeps the newest `keep` screenshots. Recordings and pinned items are never removed automatically. */
export async function pruneCaptures(keep) {
  const all = await listCaptures(10000);
  const extra = all.filter((c) => c.type !== 'video' && !c.pinned).slice(keep);
  for (const c of extra) await deleteCapture(c.id);
}

/**
 * Removes working copies that no open tab uses. Very recent ones are kept, because their editor may still be opening.
 * Returns how many were kept for that reason.
 */
export async function purgeTempCaptures(idsInUse, graceMs = 15000) {
  let recent = 0;
  for (const c of await listCaptures(Infinity, { temp: true })) {
    if (idsInUse.has(c.id)) continue;
    if (Date.now() - c.createdAt < graceMs) recent++;
    else await deleteCapture(c.id);
  }
  return recent;
}

/** Makes a small JPEG thumbnail data URL from a Blob or ImageBitmap. */
export async function makeThumb(source, max = 320) {
  const bmp = source instanceof Blob ? await createImageBitmap(source) : source;
  const scale = Math.min(1, max / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(Math.min(bmp.height * scale, max * 1.4)));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0, bmp.width, h / scale, 0, 0, w, h);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(bin)}`;
}
