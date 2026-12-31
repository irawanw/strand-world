/* blade_cover.mjs - the blade-coverage
 * number for the wrapped near lattice: the share of bottom-band pixels that
 * differ by more than a threshold between two shots of the SAME camera, one
 * with `?near=1` and one with `?near=0`. FOL cannot judge B2 (after B1 the
 * ground texture itself reads green: FOL 0.966 with the lattice off), so this
 * measures what the lattice ADDS: blades standing over the soil.
 *
 * Gate: >= 0.6 on hill_near, bottom fifth of the frame, thr 8.
 * NOTE: on a GREEN turf ground the blade colour and the soil
 * colour are close in every channel, so thr 8 undercounts real coverage; the
 * thr column is reported next to the number when the two disagree.
 *
 * Definition (fixed, like near_stats.mjs): bottom band = rows >= (1-f)H with
 * f = --band fraction (default 0.2 = the bottom fifth); a pixel counts when
 * max(|dR|,|dG|,|dB|) > --thr (default 8, in 8-bit units). Both images must
 * be the same size. Water/clouds must not enter the band - at the gate pose
 * (hill_near) the bottom fifth is ground only.
 *
 * Usage: node tools/blade_cover.mjs on.png off.png [--band 0.2] [--thr 8]
 * Output: `cover 0.612  (123456/201600 px, band 0.2, thr 8)` to stdout.
 * How to change safely: the gate number was produced with THIS definition;
 * changing band or thr moves the gate - re-measure before quoting old numbers. */
import { resolve } from 'node:path';
import sharp from 'sharp';

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? Number(argv[i + 1]) : dflt;
};
/* Positional = everything except an option AND the value it consumed. */
const OPT_NAMES = ['band', 'thr'];
const pos = argv.filter((a, i) => {
  if (a.startsWith('--')) return false;
  const prev = argv[i - 1];
  return !(prev && prev.startsWith('--') && OPT_NAMES.includes(prev.slice(2)));
});
if (pos.length !== 2) {
  console.error('usage: node tools/blade_cover.mjs on.png off.png [--band 0.2] [--thr 8]');
  process.exit(1);
}
const BAND = opt('band', 0.2);
const THR = opt('thr', 8);

async function bandPixels(p) {
  const { data, info } = await sharp(resolve(p))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const y0 = Math.floor(info.height * (1 - BAND));
  return { data, w: info.width, h: info.height, ch, y0 };
}

const a = await bandPixels(pos[0]);
const b = await bandPixels(pos[1]);
if (a.w !== b.w || a.h !== b.h) {
  console.error(`size mismatch ${a.w}x${a.h} vs ${b.w}x${b.h}`);
  process.exit(1);
}
let diff = 0;
let total = 0;
for (let y = a.y0; y < a.h; y++) {
  for (let x = 0; x < a.w; x++) {
    const i = (y * a.w + x) * a.ch;
    const d =
      Math.abs(a.data[i] - b.data[i]) > THR ||
      Math.abs(a.data[i + 1] - b.data[i + 1]) > THR ||
      Math.abs(a.data[i + 2] - b.data[i + 2]) > THR;
    if (d) diff++;
    total++;
  }
}
console.log(
  `cover ${(diff / total).toFixed(3)}  (${diff}/${total} px, band ${BAND}, thr ${THR})`
);
