/* sea_motion.mjs - the wave-motion gate: do the waves actually MOVE?
 * Purpose: a displaced sea mesh can be geometrically correct in a single frame and
 * still be a frozen picture - the FFT sim's clock, the cascade texture swap or the
 * uv scale can each pin the surface without any console error. The gate is a
 * TWO-FRAME test: the same camera at two sim milestones 0.5 s apart (the
 * `sea_waves` pose with "frames": [240, 270]) must differ on a real fraction of the
 * SEA pixels.
 * Usage: node tools/sea_motion.mjs shots/latest/sea_waves_0.png shots/latest/sea_waves_1.png
 * Output: one line per run - the sea band used, the % of its pixels that changed, and
 * PASS/FAIL against the gate (2 %). Exit code 1 on FAIL so a script can chain on it.
 * Sea pixels: the bottom `--band` fraction of the frame (default 0.4), which for the
 * sea poses' pitch is unbroken water. Deliberately geometric, not colour-keyed: the
 * sky would be keyed by the cloud motion and by the fog band, and both change for
 * reasons that have nothing to do with the sea.
 * Invariants: reads only the two files; a changed pixel is a max-channel delta above
 * `--delta` (default 8/255), which is above the tone-mapped dither noise the post
 * chain adds, so a static surface really does read 0 %.
 * How to change safely: this is a gate, not a renderer - if the poses move, fix the
 * band fraction in the call, not the threshold here. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const args = process.argv.slice(2);
const numFlag = (name, dflt) => {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = Number(args[i + 1]);
  args.splice(i, 2);
  return v;
};
const band = numFlag('--band', 0.4);
const delta = numFlag('--delta', 8);
const gate = numFlag('--gate', 2);

if (args.length !== 2) {
  console.error('usage: node tools/sea_motion.mjs A.png B.png [--band 0.4] [--delta 8] [--gate 2]');
  process.exit(2);
}
const read = (p) => PNG.sync.read(fs.readFileSync(p));
const a = read(args[0]);
const b = read(args[1]);
if (a.width !== b.width || a.height !== b.height) {
  console.error(`size mismatch: ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  process.exit(2);
}

const y0 = Math.floor(a.height * (1 - band));
let sea = 0;
let changed = 0;
let worst = 0;
for (let y = y0; y < a.height; y++) {
  for (let x = 0; x < a.width; x++) {
    const i = (y * a.width + x) * 4;
    const d = Math.max(
      Math.abs(a.data[i] - b.data[i]),
      Math.abs(a.data[i + 1] - b.data[i + 1]),
      Math.abs(a.data[i + 2] - b.data[i + 2])
    );
    sea++;
    if (d > worst) worst = d;
    if (d > delta) changed++;
  }
}
const pct = (100 * changed) / Math.max(1, sea);
const pass = pct >= gate;
console.log(
  `${args[0].split('/').pop()} vs ${args[1].split('/').pop()}: ` +
    `sea band y=${y0}..${a.height} (${sea} px), moved ${pct.toFixed(2)} % ` +
    `(>${delta}/255), max delta ${worst} -> ${pass ? 'PASS' : 'FAIL'} (gate ${gate} %)`
);
process.exit(pass ? 0 : 1);
