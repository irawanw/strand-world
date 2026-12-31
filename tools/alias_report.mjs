/* alias_report.mjs - relief and staircase (lattice aliasing) report at a spot.
 * Two numbers decide the P2.0b2b ridge-aliasing work, and both come from the
 * analytic field, so they are comparable across code states:
 *  - gradient census over a box: mean/p99/max |grad H| in m/m (11.4 m/m = 85 deg
 *    is what the un-constrained ridged field reached; the relief limit exists to
 *    bring that down without flattening the walkable benches), and
 *  - per-level tooth height |h[i+1] - 2h[i] + h[i-1]| over rng interior cells,
 *    in metres and as a fraction of one cell, for two lattices of the same
 *    square: `raw` = the continuous heightAt sampled at the lattice points (what
 *    a node would draw with no octave pre-filter) and `mesh` = sampleGrid at
 *    that spacing, i.e. the data the worker uploads, which carries the fade.
 * Run: node tools/alias_report.mjs [seed] [x] [z] [halfM]
 * Throwaway diagnostic: produced the P2.0b2b before/after numbers in TRACKER.md.
 * Needs vite's SSR loader because the height code is TypeScript. */
import { createServer } from 'vite';
const SEED = Number(process.argv[2] ?? 7); // world seed

const HALF = Number(process.argv[5] ?? 1000); // gradient census half-box, metres
const X = Number(process.argv[3] ?? 2560);
const Z = Number(process.argv[4] ?? -2442);
const CELLS = Number(process.argv[6] ?? 60); // rng cells per level

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const hmod = await s.ssrLoadModule('/src/world/height/height.ts');
const amod = await s.ssrLoadModule('/src/render/terrain/aliasing.ts');
const qmod = await s.ssrLoadModule('/src/render/terrain/quadtree.ts');
const cmod = await s.ssrLoadModule('/src/config/terrain.ts');
// Band-limit knobs, so a tuning sweep does not need five edits:
//   RIDGE_P=1.9 RIDGE_W=1,1,0.55,0 node tools/alias_report.mjs ...
if (process.env.RIDGE_P) cmod.HEIGHT_V1.ridgePower = Number(process.env.RIDGE_P);
if (process.env.RIDGE_W)
  cmod.HEIGHT_V1.ridgeOctaveWeights = process.env.RIDGE_W.split(',').map(Number);
if (process.env.CREASE !== undefined)
  cmod.HEIGHT_V1.ridgeCrease = Number(process.env.CREASE);
if (process.env.MAXM) cmod.HEIGHT_V1.mountainMaxM = Number(process.env.MAXM);
if (process.env.DETAIL_W)
  cmod.HEIGHT_V1.detailOctaveWeights = process.env.DETAIL_W.split(',').map(Number);
console.log(
  `ridge: power ${cmod.HEIGHT_V1.ridgePower} ` +
    `crease ${cmod.HEIGHT_V1.ridgeCrease} ` +
    `ridgeW [${cmod.HEIGHT_V1.ridgeOctaveWeights}] ` +
    `detailW [${cmod.HEIGHT_V1.detailOctaveWeights}]`
);

const H = new hmod.HeightV1(SEED);
const GRID = qmod.GRID;

console.log(`seed ${SEED} around (${X}, ${Z})  ground ${H.heightAt(X, Z).toFixed(0)} m`);
console.log(
  'level  size  step |    raw  mean   p95    max  /cell    px |   mesh  mean   p95    max  /cell    px'
);
console.log('// raw (heightAt) and mesh (sampleGrid) must agree: one field per ring');
for (let level = 2; level <= 8; level++) {
  const size = 64 * 2 ** level;
  const step = size / (GRID - 1);
  const nx = Math.floor((X - size / 2) / size) * size;
  const nz = Math.floor((Z - size / 2) / size) * size;
  const raw = new Float32Array(GRID * GRID);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) raw[j * GRID + i] = H.heightAt(nx + i * step, nz + j * step);
  }
  const mesh = new Float32Array(GRID * GRID);
  H.sampleGrid(nx, nz, step, GRID, mesh);
  const row = (heights) => {
    // px as seen from 4 node-widths away (roughly the distance a node at this
    // level is drawn at) with a 1000 px focal: same units as the shot gate.
    const a = amod.nodeAliasing(
      SEED,
      { level, x: nx, z: nz, size, heights },
      CELLS,
      nx + size / 2 - 4 * size,
      nz + size / 2,
      1000
    );
    const v = [...a.vals].sort((p, q) => p - q);
    const p95 = v[Math.min(v.length - 1, Math.floor(v.length * 0.95))];
    return [
      (a.sum / v.length).toFixed(2).padStart(6),
      p95.toFixed(2).padStart(6),
      a.max.toFixed(2).padStart(6),
      (a.max / step).toFixed(3).padStart(7),
      Math.max(...a.px).toFixed(1).padStart(6)
    ].join('');
  };
  console.log(
    `${String(level).padStart(5)} ${String(size).padStart(5)} ${step.toFixed(1).padStart(5)} |` +
      `   raw${row(raw)} |   mesh${row(mesh)}`
  );
}


const grads = [];
for (let z = Z - HALF; z <= Z + HALF; z += 25) {
  for (let x = X - HALF; x <= X + HALF; x += 25) {
    const gx = (H.heightAt(x + 8, z) - H.heightAt(x - 8, z)) / 16;
    const gz = (H.heightAt(x, z + 8) - H.heightAt(x, z - 8)) / 16;
    grads.push(Math.hypot(gx, gz));
  }
}
const g = [...grads].sort((p, q) => p - q);
const at = (f) => g[Math.min(g.length - 1, Math.floor(g.length * f))];
const over = (t) => (grads.filter((v) => v > t).length / grads.length) * 100;
console.log(
  `\n|grad| over ${HALF * 2} m box (${grads.length} samples, probe +-8 m): ` +
    `mean ${at(0.5).toFixed(2)} p99 ${at(0.99).toFixed(2)} max ${g[g.length - 1].toFixed(2)} m/m; ` +
    `above 2.5 m/m ${over(2.5).toFixed(2)}%, above 4 m/m ${over(4).toFixed(2)}%`
);

// vite's SSR server keeps a handle open even after close(); exit explicitly so
// this can be driven from a tuning loop.
process.exit(0);