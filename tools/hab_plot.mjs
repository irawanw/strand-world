/* hab_plot.mjs - scout the HABITAT LAB plot (docs/G13_HABITAT.md 4, H0): find a
 * 10 x 10 m square of the real island that holds the whole habitat in one frame.
 *
 * Purpose: the lab needs moist, dry, bank and flat inside 10 m, so the plot must
 * sit on a 10-20 deg slope with a HOLLOW at its foot (concave, where water and
 * seeds collect) and a CONVEX LIP inside the square (the dry brow). This scans
 * candidate centres on a grid, scores each on exactly those conditions and prints
 * the numbers, so the choice in config/habitatLab.ts is a measurement, not a guess.
 *
 * Node only (no Chrome, no WebGL): it loads the SHIPPED field through
 * tools/demField.mjs - the same DEM-mixed height the mesh draws - and the same
 * MaterialFields/queryAt the ground splat uses, so slope, moisture and curvature
 * here are the numbers the game will see.
 *
 * Usage:
 *   node tools/hab_plot.mjs [--centre -1837,-4069] [--seed 7] [--size 10]
 *       [--scan 120] [--step 4] [--top 10] [--minH 3]
 * stdout: one row per candidate, best first, then the winner's per-point grid.
 *
 * Invariants: curvature is the DEM's own (queryAt), NOT a second finite
 * difference, so the sign convention matches the splat table; the score is a soft
 * penalty, so a plot that is 9 deg or 21 deg still ranks (the brief gives a
 * range, not a point). How to change safely: change a weight or a band here and
 * re-run before quoting any previous ranking. */
import { loadField } from './demField.mjs';
import { createServer } from 'vite';

const argv = process.argv.slice(2);
const arg = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const [cx0, cz0] = String(arg('centre', '-1837,-4069')).split(',').map(Number);
const seed = Number(arg('seed', 7));
const size = Number(arg('size', 10));
const scan = Number(arg('scan', 120));
const step = Number(arg('step', 4));
const topN = Number(arg('top', 10));
const minH = Number(arg('minH', 3));

const { field } = await loadField(seed);
const srv = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const { queryAt } = await srv.ssrLoadModule('/src/world/materials/splat.ts');
const { MaterialFields } = await srv.ssrLoadModule('/src/world/materials/fields.ts');
await srv.close();
const fields = new MaterialFields(seed, field);

/* one sample per 2 m of the plot (the forb bake's own cell size) */
const G = Math.max(3, Math.round(size / 2));
const half = size / 2;

function measure(cx, cz) {
  let hMin = Infinity;
  let hMax = -Infinity;
  let slope = 0;
  let moist = 0;
  let curvMin = Infinity;
  let curvMax = -Infinity;
  let lowH = Infinity;
  let lowCurv = 0;
  let highH = -Infinity;
  let highCurv = 0;
  let n = 0;
  const rows = [];
  for (let i = 0; i < G; i++) {
    const row = [];
    for (let j = 0; j < G; j++) {
      const x = cx - half + ((j + 0.5) * size) / G;
      const z = cz - half + ((i + 0.5) * size) / G;
      const q = queryAt(field, fields, x, z);
      const h = q.h ?? field.heightAt(x, z);
      hMin = Math.min(hMin, h);
      hMax = Math.max(hMax, h);
      slope += q.slopeDeg;
      moist += q.moisture;
      curvMin = Math.min(curvMin, q.curvature);
      curvMax = Math.max(curvMax, q.curvature);
      if (h < lowH) {
        lowH = h;
        lowCurv = q.curvature;
      }
      if (h > highH) {
        highH = h;
        highCurv = q.curvature;
      }
      row.push({ h, slopeDeg: q.slopeDeg, moisture: q.moisture, curvature: q.curvature });
      n++;
    }
    rows.push(row);
  }
  return {
    cx,
    cz,
    slope: slope / n,
    span: hMax - hMin,
    moist: moist / n,
    curvMin,
    curvMax,
    /* the hollow is at the FOOT only if the LOWEST point is concave, and the lip
     * is real only if the HIGHEST point is convex - a slope that merely tilts has
     * both curvatures near zero and scores nothing. */
    hollow: -lowCurv,
    lip: highCurv,
    hMin,
    rows
  };
}

const out = [];
for (let x = cx0 - scan / 2; x <= cx0 + scan / 2; x += step) {
  for (let z = cz0 - scan / 2; z <= cz0 + scan / 2; z += step) {
    const m = measure(x, z);
    if (m.hMin < minH) continue; // water or fjord floor: not a plot
    const d = Math.hypot(x - cx0, z - cz0);
    if (d > scan / 2) continue;
    const score =
      -Math.abs(m.slope - 15) * 2 - // the 10-20 deg band, soft
      Math.max(0, 1.2 - m.span) * 3 - // needs relief for bank + flat
      Math.max(0, 0.02 - m.hollow) * 60 - // a hollow at the foot
      Math.max(0, 0.02 - m.lip) * 60 - // a convex brow inside the square
      d * 0.05; // near the meadow
    out.push({ ...m, score, d });
  }
}
out.sort((a, b) => b.score - a.score);
console.log(`plot ${size} m, scan ${scan} m around (${cx0},${cz0}), seed ${seed}, minH ${minH}`);
console.log('centre                 score  slope  span  moist  curvMin  curvMax  hollow  lip    dist');
for (const r of out.slice(0, topN)) {
  console.log(
    `(${r.cx.toFixed(1)},${r.cz.toFixed(1)})`.padEnd(24) +
      `${r.score.toFixed(2).padStart(6)} ${r.slope.toFixed(1).padStart(5)} ${r.span
        .toFixed(2)
        .padStart(5)} ${r.moist.toFixed(2).padStart(6)} ${r.curvMin.toFixed(4).padStart(8)} ${r.curvMax
        .toFixed(4)
        .padStart(8)} ${r.hollow.toFixed(4).padStart(7)} ${r.lip.toFixed(4).padStart(6)} ${r.d
        .toFixed(0)
        .padStart(5)}`
  );
}
const w = out[0];
if (w) {
  console.log(`\nwinner (${w.cx.toFixed(2)},${w.cz.toFixed(2)}) ground ${w.hMin.toFixed(2)}..${(w.hMin + w.span).toFixed(2)} m`);
  for (const row of w.rows)
    console.log(
      row
        .map((p) => `${p.h.toFixed(1).padStart(5)}/${p.slopeDeg.toFixed(0).padStart(2)}deg/${p.curvature.toFixed(3)}`)
        .join('  ')
    );
}
