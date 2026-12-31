/* hab_width.mjs - how wide the worn path's CORE actually is, on the CPU.
 * Purpose: the R3 review said the sward still covers the dirt (m1) and the path
 * reads as a thin line (m2). The dirt is painted by the GPU (`lib/trail.glsl`) and
 * the sward is killed by the CPU (`habitatTrailGrassMul`), so "why is there grass
 * on the path" is a question about whether those two agree on the width. This
 * prints the CPU answer at one point: the grass multiplier and the trail's core /
 * edge influence on a grid across the line, in metres.
 * Usage: node tools/hab_width.mjs --at x,z [--span 2.5] [--step 0.25]
 * Output: an ASCII map (core 0-9, `#` where the sward is zeroed) plus the widths.
 * Invariants: arms the habitat lab in THIS process only; nothing is written; the
 * shipped world is not involved (the lab gate is what makes all of this lab-only).
 * How to change safely: the numbers are read from the composition, so any width
 * change shows here first - compare against the plate before touching the shader. */
import { loadWorldModules } from './lib/ssrWorld.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const [ax, az] = arg('at', '-1813.75,-4040.44').split(',').map(Number);
const span = Number(arg('span', 2.5));
const step = Number(arg('step', 0.25));

const W = await loadWorldModules();
const lab = await W.srv.ssrLoadModule('/src/config/habitatLab.ts');
const tr = await W.srv.ssrLoadModule('/src/world/habitat/trail.ts');
lab.armHabitatLab(true, 'meadowSlope');
const comp = lab.habitatLabComposition();
const shape = lab.habitatLabTrail();
if (!comp?.trail || !shape) {
  console.log('no trail armed');
  process.exit(1);
}
const rules = comp.trail;
console.log(
  `trail rules: widthMinM ${rules.widthMinM} widthMaxM ${rules.widthMaxM} wobbleM ${rules.wobbleM} ` +
    `fadeInM ${rules.fadeInM ?? '-'} coreGrassZero ${rules.coreGrassZero} edgeShortFrac ${rules.edgeShortFrac}`
);
console.log(`segments ${shape.segs?.length ?? '?'} at (${ax}, ${az})`);

const cols = Math.ceil((span * 2) / step) + 1;
let coreMax = 0;
let bareW = 0;
let dirtW = 0;
const rows = [];
for (let j = 0; j < cols; j++) {
  const dz = -span + j * step;
  let line = '';
  let bareRow = '';
  let anyCore = 0;
  for (let i = 0; i < cols; i++) {
    const dx = -span + i * step;
    const inf = tr.trailInfluence(shape, ax + dx, az + dz);
    const mul = lab.habitatTrailGrassMul(ax + dx, az + dz);
    anyCore = Math.max(anyCore, inf.core);
    line += inf.core > 0.94 ? '9' : inf.core > 0.02 ? String(Math.round(inf.core * 9)) : '.';
    bareRow += mul <= 0.001 ? '#' : mul < 0.999 ? '+' : '.';
  }
  coreMax = Math.max(coreMax, anyCore);
  const bare = bareRow.split('').filter((c) => c === '#').length * step;
  const dirt = line.split('').filter((c) => c !== '.').length * step;
  bareW = Math.max(bareW, bare);
  dirtW = Math.max(dirtW, dirt);
  rows.push(`z${(az + dz).toFixed(2)} core[${line}] bare[${bareRow}]`);
}
for (const r of rows) console.log(r);
console.log(
  `core max ${coreMax.toFixed(2)}  widest core row ${dirtW.toFixed(2)} m  widest bare row ${bareW.toFixed(2)} m`
);
await W.srv.close();
