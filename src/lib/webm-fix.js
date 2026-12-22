// Chrome's MediaRecorder writes WebM files without a Duration, so players can't seek them.
// This adds the Duration element to the Segment > Info block. Returns the original blob on any problem.

const ID_EBML = 0x1a45dfa3, ID_SEGMENT = 0x18538067, ID_INFO = 0x1549a966;
const ID_DURATION = 0x4489, ID_TIMECODESCALE = 0x2ad7b1;

function readVint(buf, pos, keepMarker) {
  const first = buf[pos];
  if (first === undefined) return null;
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
  if (len > 8) return null;
  let value = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = buf[pos + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value, len, unknown: !keepMarker && allOnes };
}

function encodeSize(n, len = 8) {
  const out = new Uint8Array(len);
  let v = n;
  for (let i = len - 1; i >= 1; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
  out[0] = (0x80 >> (len - 1)) | v;
  return out;
}

export async function fixWebmDuration(blob, durationMs) {
  try {
    const headLen = Math.min(blob.size, 256 * 1024);
    const buf = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
    let pos = 0;
    const ebml = readVint(buf, pos, true);
    if (!ebml || ebml.value !== ID_EBML) return blob;
    pos += ebml.len;
    const ebmlSize = readVint(buf, pos);
    pos += ebmlSize.len + ebmlSize.value;

    const seg = readVint(buf, pos, true);
    if (!seg || seg.value !== ID_SEGMENT) return blob;
    const segSizePos = pos + seg.len;
    const segSize = readVint(buf, segSizePos);
    pos = segSizePos + segSize.len;

    while (pos < buf.length) {
      const id = readVint(buf, pos, true);
      if (!id) return blob;
      const size = readVint(buf, pos + id.len);
      if (!size || size.unknown) return blob;
      const dataStart = pos + id.len + size.len;
      const end = dataStart + size.value;
      if (id.value === ID_INFO) {
        if (end > buf.length) return blob;
        // scan children
        let p = dataStart, scale = 1000000;
        while (p < end) {
          const cid = readVint(buf, p, true);
          const csz = readVint(buf, p + cid.len);
          const cdata = p + cid.len + csz.len;
          if (cid.value === ID_DURATION) return blob; // already has one
          if (cid.value === ID_TIMECODESCALE) {
            scale = 0;
            for (let i = 0; i < csz.value; i++) scale = scale * 256 + buf[cdata + i];
          }
          p = cdata + csz.value;
        }
        const dur = new Uint8Array(11);
        dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88;
        new DataView(dur.buffer).setFloat64(3, (durationMs * 1e6) / scale);
        const body = buf.slice(dataStart, end);
        const newSize = body.length + dur.length;
        const header = new Uint8Array([0x15, 0x49, 0xa9, 0x66, ...encodeSize(newSize, 8)]);
        const parts = [buf.slice(0, pos), header, body, dur, blob.slice(end)];
        if (!segSize.unknown) {
          // patch the Segment size in place (same byte length)
          const grown = segSize.value + (header.length + newSize) - (end - pos);
          const patched = encodeSize(grown, segSize.len);
          const before = buf.slice(0, pos);
          before.set(patched, segSizePos);
          parts[0] = before;
        }
        return new Blob(parts, { type: blob.type });
      }
      pos = end;
    }
  } catch (e) {
    console.warn('webm duration fix failed', e);
  }
  return blob;
}
