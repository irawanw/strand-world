/* rp1_crop.mjs - 4x grass crop for the RP1 dots pair (docs/arch/RP1_BRIEF.md gates).
 * Purpose: cut the SAME window out of two pulled shots and scale it 4x, so the
 *   before|after plate shows blade-level pixels, not a whole frame. No GPU, no
 *   Chrome: sharp over the JPGs the shot run already pulled.
 * Usage: node tools/rp1_crop.mjs --in <a.jpg> --out <a_crop.jpg> [--crop x,y,w,h]
 *        repeat per file; the crop box MUST be identical across arms (same cam).
 * Default crop: bottom-centre 360x200 of a 1280x720 frame - at u3crisp eye level
 *   that window is sward, sky-free. Outputs are written at 4x nearest-neighbour
 *   (a crop is read for STRUCTURE: dots, dashes, blade width - not for tone).
 * How to change safely: keep one box for every arm; a per-arm box is not a pair. */
import sharp from 'sharp';

const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};
const src = flag('--in');
const dst = flag('--out');
const [x, y, w, h] = (flag('--crop') ?? '460,460,360,200').split(',').map(Number);
if (!src || !dst) {
  console.error('usage: rp1_crop.mjs --in a.jpg --out a_crop.jpg [--crop x,y,w,h]');
  process.exit(2);
}
await sharp(src).extract({ left: x, top: y, width: w, height: h })
  .resize(w * 4, h * 4, { kernel: sharp.kernel.nearest })
  .jpeg({ quality: 92 })
  .toFile(dst);
console.log(`rp1_crop: ${src} -> ${dst} (${w}x${h} @ ${x},${y}, 4x)`);
