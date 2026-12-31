/* pngRgba.ts (KINDS_AT_SCALE K2) - exact RGBA8 pixels of a baked atlas PNG.
 * Purpose: the impostor texture ARRAY needs the atlas bytes as baked. A canvas round trip
 *   premultiplies alpha and loses the coverage-premultiplied normal/depth texels at low
 *   coverage; this reads the file itself (inflate + PNG row unfilter) instead.
 * Inputs: a PNG URL (8-bit RGBA, non-interlaced - what bakePackAtlas.atlasPng writes).
 * Outputs: { width, height, data } with row 0 = the image's TOP row.
 * Invariants: throws on any other PNG layout rather than guessing. */
import { unzlibSync } from 'fflate';

export interface Rgba8 { width: number; height: number; data: Uint8Array }

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

export async function fetchPngRgba(url: string): Promise<Rgba8> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer()), dv = new DataView(buf.buffer);
  let off = 8, width = 0, height = 0;
  const idat: Uint8Array[] = [];
  while (off < buf.length) {
    const len = dv.getUint32(off), type = String.fromCharCode(...buf.subarray(off + 4, off + 8));
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(off + 8); height = dv.getUint32(off + 12);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error(`${url}: not 8-bit RGBA non-interlaced`);
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  idat.reduce((o, c) => { joined.set(c, o); return o + c.length; }, 0);
  const raw = unzlibSync(joined), stride = width * 4, out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!, src = y * (stride + 1) + 1, dst = y * stride, up = dst - stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x]!, a = x >= 4 ? out[dst + x - 4]! : 0, b = y > 0 ? out[up + x]! : 0;
      const c = x >= 4 && y > 0 ? out[up + x - 4]! : 0;
      out[dst + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 255;
    }
  }
  return { width, height, data: out };
}
