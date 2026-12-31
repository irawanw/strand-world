/* img_pair.mjs — before/after review plate: stack two PNGs of the same camera.
 * Purpose: a cost lever that changes pixels needs ONE image the planner can
 *   look at: the old plate on top, the new plate under it, same crop, plus an
 *   optional amplified-difference band that shows WHERE the change lands
 *   (a distance fade should light up one horizontal band, not the whole frame).
 * Usage: node tools/img_pair.mjs <before.png> <after.png> <out.png>
 *          [--crop y0,y1]  pixel rows of the source plates to keep
 *          [--amp N]        add a third row: per-pixel max-channel delta x N
 * Invariants: both inputs must be the same size; the output is 2 (or 3) times
 *   the crop height. Pure pixel work, no browser, no network.
 * How to change safely: keep the row order (before, after, diff) - the review
 *   reads it top to bottom. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(n);
  return i < 0 ? d : argv.splice(i, 2)[1];
};
const [beforeP, afterP, outP] = argv;
if (!beforeP || !afterP || !outP) {
  console.error('usage: img_pair.mjs <before> <after> <out> [--crop y0,y1] [--amp N]');
  process.exit(2);
}
const a = PNG.sync.read(fs.readFileSync(beforeP));
const b = PNG.sync.read(fs.readFileSync(afterP));
if (a.width !== b.width || a.height !== b.height) {
  console.error(`size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  process.exit(2);
}
const crop = flag('--crop', '');
const [y0, y1] = crop
  ? crop.split(',').map(Number)
  : [0, a.height];
const H = Math.min(y1, a.height) - y0;
const amp = Number(flag('--amp', '0'));
const rows = amp > 0 ? 3 : 2;
const out = new PNG({ width: a.width, height: H * rows });

const copy = (src, row) => {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < a.width; x++) {
      const s = ((y0 + y) * a.width + x) << 2;
      const d = ((row * H + y) * a.width + x) << 2;
      out.data[d] = src.data[s];
      out.data[d + 1] = src.data[s + 1];
      out.data[d + 2] = src.data[s + 2];
      out.data[d + 3] = 255;
    }
  }
};
copy(a, 0);
copy(b, 1);
if (amp > 0) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < a.width; x++) {
      const s = ((y0 + y) * a.width + x) << 2;
      const d = ((2 * H + y) * a.width + x) << 2;
      const e = Math.min(255, amp * Math.max(
        Math.abs(a.data[s] - b.data[s]),
        Math.abs(a.data[s + 1] - b.data[s + 1]),
        Math.abs(a.data[s + 2] - b.data[s + 2])));
      out.data[d] = e;
      out.data[d + 1] = 255 - e;
      out.data[d + 2] = 0;
      out.data[d + 3] = 255;
    }
  }
}
fs.mkdirSync(outP.slice(0, outP.lastIndexOf('/')), { recursive: true });
fs.writeFileSync(outP, PNG.sync.write(out));
const band = crop ? `rows ${y0}-${y1}` : 'full frame';
console.log(`wrote ${outP} (${a.width}x${out.height}, ${band}, ${rows} rows: before, after${amp > 0 ? ', diff x' + amp : ''})`);
