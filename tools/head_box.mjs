#!/usr/bin/env node
/* head_box.mjs - print the bounding box of the WHITE head inside a rectangle of
 * a PNG/JPEG, so tools/head_pair.mjs can match a reference photo to our render
 * at the same head size without eyeballing pixel coordinates.
 *
 * Usage: node tools/head_box.mjs <img> <x> <y> <w> <h> [minLuma=200] [maxSat=0.18]
 * Output: `x y w h count` on stdout (0 0 0 0 0 when nothing qualifies).
 *
 * Invariants: "white" = luma >= minLuma AND (max-min)/max <= maxSat, i.e. a
 * bright, near-neutral pixel - the ray florets of a daisy. The rectangle is
 * mandatory because a photograph's sky is white too. sharp decodes both formats,
 * so this runs on any box (no browser, no GPU). Throwaway review tool. */
import sharp from 'sharp';

const [imgPath, xs, ys, ws, hs, lumaS, satS] = process.argv.slice(2);
const [x0, y0, w0, h0] = [xs, ys, ws, hs].map(Number);
const minLuma = Number(lumaS ?? 200);
const maxSat = Number(satS ?? 0.18);

const { data, info } = await sharp(imgPath)
  .raw()
  .toBuffer({ resolveWithObject: true });
const ch = info.channels;
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
let n = 0;
for (let y = y0; y < Math.min(y0 + h0, info.height); y++) {
  for (let x = x0; x < Math.min(x0 + w0, info.width); x++) {
    const s = (y * info.width + x) * ch;
    const r = data[s];
    const g = data[s + 1];
    const b = data[s + 2];
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const mx = Math.max(r, g, b);
    if (luma < minLuma || mx <= 0) continue;
    if ((mx - Math.min(r, g, b)) / mx > maxSat) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    n++;
  }
}
if (!n) {
  console.log('0 0 0 0 0');
  process.exit(1);
}
console.log(`${minX} ${minY} ${maxX - minX + 1} ${maxY - minY + 1} ${n}`);
