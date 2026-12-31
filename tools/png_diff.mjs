/* png_diff.mjs - print the pixel diff of two PNGs (changed-pixel share, max and
 * mean channel delta). Decode lives in tools/lib/png.mjs, shared with the plate
 * counters. Usage: node tools/png_diff.mjs a.png b.png */
import { decodePng } from './lib/png.mjs';

const [A, B] = process.argv.slice(2);
const a = decodePng(A), b = decodePng(B);
if (a.w !== b.w || a.h !== b.h) { console.log('SIZE DIFF', a.w, a.h, b.w, b.h); process.exit(0); }
let diffPx = 0, maxc = 0, sum = 0, n = 0;
for (let i = 0; i < a.px.length; i += a.ch) {
  for (let c = 0; c < 3; c++) {
    const dv = Math.abs(a.px[i + c] - b.px[i + c]);
    if (dv) diffPx++;
    if (dv > maxc) maxc = dv;
    sum += dv; n++;
  }
}
console.log(`${A.split('/').pop()} vs ${B.split('/').pop()}: diffPx ${(100 * diffPx / n).toFixed(4)}% max ${maxc} mean ${(sum / n).toFixed(4)}`);
