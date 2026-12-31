/* box_diff.mjs - measure ONE rectangle of two plates: how many pixels moved, and
 * whether the box is brighter or darker than the ring around it.
 * Purpose: RL2.11c (planner 00:03) prices a kill arm by the pixels it changes inside
 * the planner's defect box, not by the whole-frame diff - a full-frame diff is
 * dominated by the sky and the far field, and a 744x183 box of dotted squares is
 * 1.9 % of a 1600x900 frame. So: changed px in the box at a threshold, plus the box
 * vs ring mean luminance, which says whether the defect is a light patch or a dark
 * overlay (the question the RL2.11 bisect could not answer from the whole frame).
 * Usage: node tools/box_diff.mjs <base.png> <arm.png> <x> <y> <w> <h> [thresh=8] [ring=40]
 * Output: one line: `changed>8 <n> / <total> (<pct>%) max <d> box <mean> ring <mean>`.
 * Invariants: both PNGs must be the same size; luminance is the 709 luma of the
 * decoded 8-bit sRGB pixel (a perceptual-ish scalar, not linear light) - the same
 * scalar the shot report uses. Throwaway review tool, no browser, no GPU.
 * How to change safely: the threshold is the planner's "> 8" rule; do not lower it
 * below 4 or dither noise reads as an owner. */
import { decodePng } from './lib/png.mjs';

const [A, B, xs, ys, ws, hs, threshS, ringS] = process.argv.slice(2);
const [x0, y0, w0, h0] = [xs, ys, ws, hs].map(Number);
const THRESH = Number(threshS ?? 8);
const RING = Number(ringS ?? 40);

const a = decodePng(A);
const b = decodePng(B);
if (a.w !== b.w || a.h !== b.h) {
  console.log('SIZE DIFF', a.w, a.h, b.w, b.h);
  process.exit(1);
}

const luma = (px, ch, i) => 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
const inBox = (x, y) => x >= x0 && x < x0 + w0 && y >= y0 && y < y0 + h0;
const inRing = (x, y) =>
  x >= x0 - RING && x < x0 + w0 + RING && y >= y0 - RING && y < y0 + h0 + RING && !inBox(x, y);

let changed = 0;
let total = 0;
let maxd = 0;
let boxSum = 0;
let ringSum = 0;
let ringN = 0;
for (let y = 0; y < a.h; y++) {
  for (let x = 0; x < a.w; x++) {
    const i = (y * a.w + x) * a.ch;
    const inside = inBox(x, y);
    if (inside || inRing(x, y)) {
      const la = luma(a.px, a.ch, i);
      if (inside) {
        boxSum += la;
        total++;
      } else {
        ringSum += la;
        ringN++;
      }
    }
    if (!inside) continue;
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.px[i + c] - b.px[i + c]));
    if (d > maxd) maxd = d;
    if (d > THRESH) changed++;
  }
}
const pct = total ? ((100 * changed) / total).toFixed(2) : '0.00';
console.log(
  `${B.split('/').pop()}: changed>${THRESH} ${changed} / ${total} (${pct}%) max ${maxd} ` +
    `box ${(boxSum / Math.max(1, total)).toFixed(1)} ring ${(ringSum / Math.max(1, ringN)).toFixed(1)}`
);
