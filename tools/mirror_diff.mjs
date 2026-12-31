/* mirror_diff.mjs - where do two plates differ, and how much (PF1b mirror gate).
 * Purpose: the agreed PF1b gate says the sea's mirror must still read - "hills +
 * palms" - while the two offscreen passes stay cheap. A plate alone cannot answer that:
 * the mirrored palm image is a few dark texels on glitter. This compares two PNGs of the
 * SAME pose (one with the scatter allowed in the mirror, one with it hidden) and says
 * WHERE the difference lives, so the answer is a fact about pixels and not an opinion:
 * rows are grouped into bands, and a difference confined to the lower (water) bands with
 * the sky band unchanged is exactly "the mirror gained content".
 * Usage: node tools/mirror_diff.mjs A.png B.png [--thresh 12] [--bands 8]
 * Output: per-band mean |A-B| (0..255, luminance), the share of pixels over --thresh per
 * band, and the bounding box of the over-threshold pixels in image fractions.
 * Exit: 0 always; the numbers are the product. */
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const args = process.argv.slice(2);
const FLAGS = ['--thresh', '--bands'];
const files = args.filter((a, i) => !a.startsWith('--') && !FLAGS.includes(args[i - 1]));
if (files.length !== 2) {
  console.error('usage: node tools/mirror_diff.mjs A.png B.png [--thresh 12] [--bands 8]');
  process.exit(2);
}
const num = (flag, dflt) => {
  const i = args.indexOf(flag);
  return i < 0 ? dflt : Number(args[i + 1]);
};
const thresh = num('--thresh', 12);
const bands = num('--bands', 8);

const a = PNG.sync.read(readFileSync(files[0]));
const b = PNG.sync.read(readFileSync(files[1]));
if (a.width !== b.width || a.height !== b.height) {
  console.error(`size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  process.exit(2);
}
const bandH = Math.floor(a.height / bands);
const sum = new Float64Array(bands);
const over = new Int32Array(bands);
const n = new Int32Array(bands);
let minX = a.width;
let maxX = -1;
let minY = a.height;
let maxY = -1;
let total = 0;
for (let y = 0; y < a.height; y++) {
  const band = Math.min(bands - 1, Math.floor(y / bandH));
  for (let x = 0; x < a.width; x++) {
    const p = (a.width * y + x) << 2;
    // Rec.709 luma, the same weighting the shot harness reports, so a hue-only change
    // does not read as a difference and a shaded palm does.
    const la = 0.2126 * a.data[p] + 0.7152 * a.data[p + 1] + 0.0722 * a.data[p + 2];
    const lb = 0.2126 * b.data[p] + 0.7152 * b.data[p + 1] + 0.0722 * b.data[p + 2];
    const dd = Math.abs(la - lb);
    sum[band] += dd;
    n[band]++;
    if (dd > thresh) {
      over[band]++;
      total++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
}
const rows = [];
for (let i = 0; i < bands; i++) {
  rows.push({
    band: `${(i / bands).toFixed(2)}-${((i + 1) / bands).toFixed(2)}`,
    meanDiff: +(sum[i] / n[i]).toFixed(2),
    overThreshPct: +((100 * over[i]) / n[i]).toFixed(2),
  });
}
const box =
  maxX < 0
    ? null
    : {
        x0: +(minX / a.width).toFixed(3),
        x1: +(maxX / a.width).toFixed(3),
        y0: +(minY / a.height).toFixed(3),
        y1: +(maxY / a.height).toFixed(3),
      };
const out = { a: files[0], b: files[1], thresh, totalOverThreshPct: +((100 * total) / (a.width * a.height)).toFixed(3), rows, box };
console.log(JSON.stringify(out, null, 1));
writeFileSync(files[0].replace(/\.png$/, '') + '.mirror-diff.json', JSON.stringify(out, null, 1));
