// Dependency-free PDF writer for screenshots.
// - "single": one tall page that contains the whole capture (scaled only if it exceeds PDF limits)
// - "a4" / "letter": the capture is fitted to page width and split across as many pages as needed
// Images are embedded either lossless (Flate/RGB) or as high-quality JPEG.

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] };
const MAX_PT = 14400;          // PDF user-space limit per page side
const STRIP = 2048;            // image strip height in px (keeps memory low on huge captures)
const enc = new TextEncoder();

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function stripCanvas(src, sy, sh) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = sh;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, sh);
  ctx.drawImage(src, 0, sy, src.width, sh, 0, 0, src.width, sh);
  return c;
}

async function encodeStrip(c, quality) {
  if (quality === 'high') {
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.93));
    return { filter: '/DCTDecode', data: new Uint8Array(await blob.arrayBuffer()) };
  }
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const rgb = new Uint8Array(c.width * c.height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    rgb[j] = data[i]; rgb[j + 1] = data[i + 1]; rgb[j + 2] = data[i + 2];
  }
  return { filter: '/FlateDecode', data: await deflate(rgb) };
}

/**
 * @param {HTMLCanvasElement} canvas  final rendered image
 * @param {{paper?:'single'|'a4'|'letter', quality?:'lossless'|'high', pixelRatio?:number, title?:string, margin?:number}} opts
 * @returns {Promise<Blob>}
 */
export async function canvasToPdf(canvas, opts = {}) {
  const paper = opts.paper || 'single';
  const quality = opts.quality || 'lossless';
  const ratio = opts.pixelRatio || 1;
  const W = canvas.width, H = canvas.height;

  // Build a page plan: [{ w, h, slices: [{ sy, sh, x, y, dw, dh }] }]  (y measured from the top, in pt)
  const pages = [];
  if (paper === 'single') {
    let ptPerPx = 0.75 / ratio;
    const maxSide = Math.max(W, H) * ptPerPx;
    if (maxSide > MAX_PT) ptPerPx *= MAX_PT / maxSide;
    const page = { w: W * ptPerPx, h: H * ptPerPx, slices: [] };
    for (let sy = 0; sy < H; sy += STRIP) {
      const sh = Math.min(STRIP, H - sy);
      page.slices.push({ sy, sh, x: 0, y: sy * ptPerPx, dw: W * ptPerPx, dh: sh * ptPerPx });
    }
    pages.push(page);
  } else {
    const [pw, ph] = PAPER[paper] || PAPER.a4;
    const m = opts.margin ?? 24;
    const cw = pw - m * 2, ch = ph - m * 2;
    const ptPerPx = Math.min(cw / W, (0.75 / ratio) * 1.6);
    const sliceH = Math.max(1, Math.floor(ch / ptPerPx));
    const dw = W * ptPerPx;
    const x = m + (cw - dw) / 2;
    for (let top = 0; top < H; top += sliceH) {
      const page = { w: pw, h: ph, slices: [] };
      const end = Math.min(H, top + sliceH);
      for (let sy = top; sy < end; sy += STRIP) {
        const sh = Math.min(STRIP, end - sy);
        page.slices.push({ sy, sh, x, y: m + (sy - top) * ptPerPx, dw, dh: sh * ptPerPx });
      }
      pages.push(page);
    }
  }

  // ---- serialise ----
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (u8) => { parts.push(u8); length += u8.length; };
  const str = (s) => push(enc.encode(s));
  let nextId = 3; // 1 = catalog, 2 = pages, 3.. info + others
  const infoId = nextId++;
  const pageIds = [];

  const beginObj = (id) => { offsets[id] = length; str(`${id} 0 obj\n`); };
  const endObj = () => str('\nendobj\n');

  str('%PDF-1.4\n%âãÏÓ\n');

  for (const page of pages) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    const imgIds = [];
    let content = '';
    for (const [i, s] of page.slices.entries()) {
      const imgId = nextId++;
      imgIds.push(imgId);
      const c = stripCanvas(canvas, s.sy, s.sh);
      const { filter, data } = await encodeStrip(c, quality);
      beginObj(imgId);
      str(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter ${filter} /Length ${data.length} >>\nstream\n`);
      push(data);
      str('\nendstream');
      endObj();
      const yPdf = page.h - s.y - s.dh;
      content += `q ${s.dw.toFixed(3)} 0 0 ${s.dh.toFixed(3)} ${s.x.toFixed(3)} ${yPdf.toFixed(3)} cm /Im${i} Do Q\n`;
    }
    const contentBytes = enc.encode(content);
    beginObj(contentId);
    str(`<< /Length ${contentBytes.length} >>\nstream\n`);
    push(contentBytes);
    str('\nendstream');
    endObj();
    beginObj(pageId);
    const xo = imgIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ');
    str(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.w.toFixed(3)} ${page.h.toFixed(3)}] /Resources << /XObject << ${xo} >> >> /Contents ${contentId} 0 R >>`);
    endObj();
  }

  beginObj(1);
  str('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();
  beginObj(2);
  str(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  endObj();
  const esc = (s) => String(s || '').replace(/[^\x20-\x7e]/g, '').replace(/([()\\])/g, '\\$1');
  beginObj(infoId);
  str(`<< /Title (${esc(opts.title || 'Screenshot')}) /Producer (Nifa Capture) >>`);
  endObj();

  const xrefAt = length;
  const count = nextId;
  let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i++) xref += `${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`;
  str(xref);
  str(`trailer\n<< /Size ${count} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
