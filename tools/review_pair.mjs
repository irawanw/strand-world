#!/usr/bin/env node
/* review_pair.mjs - two full frames side by side (6 px white gap) + an optional 3x crop pair.
 * Usage: node tools/review_pair.mjs left.png right.png out.jpg [--crop x,y,w,h] [--scale 3]
 * Left = live or the previous step, right = this step, same cam. Output is what the planner
 * publishes under /review/<step>/; the crop pair is written as <out>_crop.<ext>.
 * Why a tool instead of a one-liner (docs/realism/README.md 1.3, RECIPES Recipe L step 7):
 * every realism checkpoint is judged on ONE picture with BEFORE on the left and AFTER on the
 * right at FULL size, and a hand-assembled pair is how a reviewer ends up comparing two
 * different cameras. Both frames come from the same plate list, so the geometry cannot lie.
 * Invariants: no resize of the full pair (a scaled pair hides a softening); the crop pair is
 * the SAME crop box on both sides, scaled by --scale with lanczos3; the gap is white so a
 * seam in the picture is never mistaken for the divider.
 * How to change safely: keep left = before and right = after; anything that labels them
 * differently belongs in the report, not in the pixels. */
import sharp from 'sharp';
const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};
const [left, right, out] = args;
if (!left || !right || !out) {
  console.error('usage: node tools/review_pair.mjs left.png right.png out.jpg [--crop x,y,w,h] [--scale 3]');
  process.exit(1);
}
const crop = flag('--crop');
const scale = Number(flag('--scale') ?? 3);
const GAP = 6;

async function pair(a, b, file) {
  const ma = await sharp(a).metadata();
  const [A, B] = await Promise.all([sharp(a).png().toBuffer(), sharp(b).png().toBuffer()]);
  await sharp({
    create: { width: ma.width * 2 + GAP, height: ma.height, channels: 3, background: '#ffffff' }
  })
    .composite([
      { input: A, left: 0, top: 0 },
      { input: B, left: ma.width + GAP, top: 0 }
    ])
    .jpeg({ quality: 90 })
    .toFile(file);
}

await pair(left, right, out);
if (crop) {
  const [x, y, w, h] = crop.split(',').map(Number);
  const cut = (f) =>
    sharp(f)
      .extract({ left: x, top: y, width: w, height: h })
      .resize(w * scale, h * scale, { kernel: 'lanczos3' })
      .png()
      .toFile(`${f}.crop.png`)
      .then(() => `${f}.crop.png`);
  await pair(await cut(left), await cut(right), out.replace(/\.(png|jpe?g)$/, '_crop.$1'));
}
console.log(out);
