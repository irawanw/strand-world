/* flower_heads.mjs - count flower HEADS in a fixed screen crop of a plate, so a
 * fade or pop test can print heads-per-step. Colour-gated connected components:
 * a dandelion ray is yellow (R >= 1.05 G, R-B >= 90, R >= 170), a daisy is a cool
 * white ring (min channel >= 165, spread <= 40). Grass (G > R), straw (R/G < 1.05)
 * and rock (dark) fall out. Prints the blob COUNT and the total head PIXEL AREA:
 * area is what shows a head arriving at FULL size instead of growing.
 *
 * Usage: node tools/flower_heads.mjs [--crop x0,y0,x1,y1] a.png b.png ...
 *   default crop 640,225,1280,585 (the centre box the drift-edge cams aim into).
 * Invariants: decode is the shared tools/lib/png.mjs reader; blobs of < 6 px are
 * dropped (single-pixel speckle), > 5000 px (a sunlit patch). No GPU, no browser,
 * pure Node - safe on the 3060 box through tools/rf.sh. */
import { decodePng } from './lib/png.mjs';

const argv = process.argv.slice(2);
const cropAt = argv.indexOf('--crop');
const cropArg = cropAt >= 0 ? argv[cropAt + 1] : '640,225,1280,585';
const files = argv.filter((a, n) => !a.startsWith('--') && !(cropAt >= 0 && n === cropAt + 1));
const [cx0, cy0, cx1, cy1] = cropArg.split(',').map(Number);

for (const file of files) {
  const { w, h, ch, px } = decodePng(file);
  const x0 = Math.max(0, cx0), y0 = Math.max(0, cy0);
  const x1 = Math.min(w, cx1), y1 = Math.min(h, cy1);
  const cw = x1 - x0, chh = y1 - y0;
  const hit = new Uint8Array(cw * chh);
  let marks = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * ch;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const yellow = r >= 170 && r >= g * 1.05 && r - b >= 90;
      const white = mn >= 165 && mx - mn <= 40 && g >= r;
      if (yellow || white) { hit[(y - y0) * cw + (x - x0)] = 1; marks++; }
    }
  }
  /* 4-neighbour flood fill over the hit mask, iterative (no recursion depth). */
  const seen = new Uint8Array(cw * chh);
  const stack = new Int32Array(cw * chh);
  let blobs = 0, big = 0, area = 0;
  for (let n = 0; n < hit.length; n++) {
    if (!hit[n] || seen[n]) continue;
    let top = 0, size = 0;
    stack[top++] = n;
    seen[n] = 1;
    while (top > 0) {
      const p = stack[--top];
      size++;
      const px2 = p % cw, py2 = (p / cw) | 0;
      if (px2 > 0 && hit[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[top++] = p - 1; }
      if (px2 < cw - 1 && hit[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[top++] = p + 1; }
      if (py2 > 0 && hit[p - cw] && !seen[p - cw]) { seen[p - cw] = 1; stack[top++] = p - cw; }
      if (py2 < chh - 1 && hit[p + cw] && !seen[p + cw]) { seen[p + cw] = 1; stack[top++] = p + cw; }
    }
    blobs++;
    if (size >= 6 && size <= 5000) { big++; area += size; }
  }
  console.log(`${file.split('/').pop()}: heads ${big} area ${area} px (raw ${marks}, blobs ${blobs}) crop ${cropArg}`);
}
