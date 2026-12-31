/* png.mjs - the one PNG reader the plate tools share (tools/png_diff.mjs,
 * tools/flower_heads.mjs): decode a PNG to raw pixels without a dependency.
 *
 * Purpose: walk the chunk list, inflate the IDAT stream and undo the per-scanline
 *   filters (None/Sub/Up/Average/Paeth) into a tight row-major buffer.
 * Output: { w, h, ch, px } with ch = channels from the colour type and px a
 *   Buffer of h * w * ch bytes (RGB screenshots are ch 3 or 4).
 * Invariants: pure Node (zlib only) - no GPU, no browser, so it runs on the 3060
 *   box through tools/rf.sh. 8-bit depth only; anything else throws rather than
 *   guessing. Chrome writes 8-bit RGB/RGBA, which is all the shot tools read.
 * How to change safely: keep the return shape; both callers index px[i + c]. */
import fs from 'node:fs';
import zlib from 'node:zlib';

export function decodePng(file) {
  const d = fs.readFileSync(file);
  let i = 8;
  const idat = [];
  let w = 0, h = 0, ct = 0, bit = 0;
  while (i < d.length) {
    const ln = d.readUInt32BE(i);
    const typ = d.toString('ascii', i + 4, i + 8);
    const data = d.subarray(i + 8, i + 8 + ln);
    if (typ === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bit = data[8]; ct = data[9]; }
    if (typ === 'IDAT') idat.push(data);
    i += 12 + ln;
  }
  if (bit !== 8) throw new Error(`unsupported bit depth ${bit}`);
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(h * stride);
  let k = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[k++];
    const line = out.subarray(y * stride, (y + 1) * stride);
    raw.copy(line, 0, k, k + stride);
    k += stride;
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? line[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      if (ft === 1) line[x] = (line[x] + a) & 255;
      else if (ft === 2) line[x] = (line[x] + b) & 255;
      else if (ft === 3) line[x] = (line[x] + ((a + b) >> 1)) & 255;
      else if (ft === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        line[x] = (line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    }
  }
  return { w, h, ch, px: out };
}
