/* probe_grove_row.mjs (V1b-fix) - the grove-lattice triage: print, on a 10 m grid in
 * front of a camera (default: veg_grove, App.ts x 850 z 480 yaw 5.5), (a) the trees
 * the core actually places per grid cell, (b) the cluster mask alone, (c) the
 * treeline gate, and (d) the dispersion of trees per CELL (variance/mean).
 * (d) is the number that matters: a near-uniform density keeps about one candidate
 * per 12 m cell everywhere, and one-per-cell is a GRID - that is what the review
 * read as an orchard row in veg_grove. The two-octave warp in
 * world/scatter/scatter.ts clusterMask moves it from ~0 to >= 1.
 * Run: node tools/probe_grove_row.mjs   (pure CPU, no build needed) */
import { loadProbe, treeSetup } from './lib/ssrProbe.mjs';

const SEED = 7;
const { height, probe, SC, SR, TR } = await loadProbe({
  seed: SEED,
  modules: {
    SC: '/src/config/scatter.ts',
    SR: '/src/world/scatter/scatter.ts',
    TR: '/src/world/scatter/trees.ts'
  }
});
const { cfg, tree } = treeSetup({ seed: SEED, SC, TR, probe });

/* The box to probe, in metres: default the veg_grove front (App.ts x 850 z 480
 * yaw 5.5). STRAND_PROBE="x,z,cols,rows" points it at another pose's view, e.g.
 * what veg_grove_far (x 500 z 130 yaw 3.93, i.e. toward -x -z) actually sees. */
const box = (process.env.STRAND_PROBE ?? '').split(',').map(Number);
const X0 = box[0] ?? 500;
const Z0 = box[1] ?? 460;
const STEP = 10;
const NX = box[2] ?? 42;
const NZ = box[3] ?? 46;

// (a) placed trees per STEP x STEP cell.
const out = new Float32Array(cfg.maxPerCell * 40);
const placed = new Map();
for (let ix = Math.floor(X0 / cfg.cellM) - 1; ix <= Math.floor((X0 + NX * STEP) / cfg.cellM) + 1; ix++) {
  for (let iz = Math.floor(Z0 / cfg.cellM) - 1; iz <= Math.floor((Z0 + NZ * STEP) / cfg.cellM) + 1; iz++) {
    const n = tree.generateCell(ix, iz, out, 0);
    for (let i = 0; i < n; i++) {
      const px = out[i * 12] ?? 0;
      const pz = out[i * 12 + 1] ?? 0;
      const gx = Math.floor((px - X0) / STEP);
      const gz = Math.floor((pz - Z0) / STEP);
      const k = `${gx},${gz}`;
      placed.set(k, (placed.get(k) ?? 0) + 1);
    }
  }
}

const digit = (v) => (v <= 0 ? '.' : v >= 9 ? '9' : String(Math.round(v)));
console.log(`(a) trees per 10 m cell, x ${X0}..${X0 + NX * STEP} (columns), z ${Z0}.. up (rows)`);
for (let gz = 0; gz < NZ; gz++) {
  let row = '';
  for (let gx = 0; gx < NX; gx++) row += digit(placed.get(`${gx},${gz}`) ?? 0);
  console.log(`  z ${Z0 + gz * STEP}: ${row}`);
}

console.log('(b) clusterMask x10 (0 = no grove, 13 = saturated)');
for (let gz = 0; gz < NZ; gz += 2) {
  let row = '';
  for (let gx = 0; gx < NX; gx++) row += digit(tree.clusterMask(X0 + gx * STEP, Z0 + gz * STEP) * 10);
  console.log(`  z ${Z0 + gz * STEP}: ${row}`);
}

console.log('(c) suitability: alt gate x10, wet x10, 1-slope-limit hit as S');
for (let gz = 0; gz < NZ; gz += 2) {
  let row = '';
  for (let gx = 0; gx < NX; gx++) {
    const x = X0 + gx * STEP;
    const z = Z0 + gz * STEP;
    const q = SR.splatQueryOf(probe, x, z);
    const su = TR.treeSuitability(q);
    const alt = 1 - Math.min(1, Math.max(0, (height.heightAt(x, z) - (SC.SCATTER_V1.treelineM - 120)) / 120));
    row += su.total <= 0 ? 'x' : digit(alt * 10);
  }
  console.log(`  z ${Z0 + gz * STEP}: ${row}`);
}

/* (d) the lattice metric: trees per 12 m CELL. A near-uniform count (variance /
 * mean well under 1) IS the orchard - the cells are a grid and one-per-cell shows
 * it. Clumping pushes it towards and past 1. */
const cellCounts = [];
for (let ix = Math.floor(X0 / cfg.cellM); ix <= Math.floor((X0 + NX * STEP) / cfg.cellM); ix++) {
  for (let iz = Math.floor(Z0 / cfg.cellM); iz <= Math.floor((Z0 + NZ * STEP) / cfg.cellM); iz++) {
    const n = tree.generateCell(ix, iz, out, 0);
    cellCounts.push(n);
  }
}
const hist = [0, 0, 0, 0, 0];
for (const n of cellCounts) hist[Math.min(4, n)]++;
const mean = cellCounts.reduce((a, b) => a + b, 0) / Math.max(1, cellCounts.length);
const varc =
  cellCounts.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, cellCounts.length);
console.log(
  `(d) cells ${cellCounts.length}: 0:${hist[0]} 1:${hist[1]} 2:${hist[2]} 3:${hist[3]} 4+:${hist[4]}` +
    `  mean ${mean.toFixed(2)}/cell = 1 per ${(cfg.cellM ** 2 / Math.max(mean, 1e-6)).toFixed(0)} m2` +
    `  dispersion var/mean ${(varc / Math.max(mean, 1e-6)).toFixed(2)} (lattice ~0, clumped >=1)`
);

/* (e) WHY there are no trees here: the three gates of trees.ts over the same box,
 * as one line, plus the altitude band the box actually covers. `x` in (c) means
 * "no species qualifies", and this says whether altitude, wetness or slope did it. */
let aboveLine = 0;
let tooDry = 0;
let tooSteep = 0;
let qualifies = 0;
let hMin = Infinity;
let hMax = -Infinity;
for (let gz = 0; gz < NZ; gz++) {
  for (let gx = 0; gx < NX; gx++) {
    const x = X0 + gx * STEP;
    const z = Z0 + gz * STEP;
    const h = height.heightAt(x, z);
    hMin = Math.min(hMin, h);
    hMax = Math.max(hMax, h);
    const q = SR.splatQueryOf(probe, x, z);
    if (TR.treeSuitability(q).total > 0) {
      qualifies++;
      continue;
    }
    if (h > SC.SCATTER_V1.treelineM - 140) aboveLine++;
    else if (q.moisture < 0.28) tooDry++;
    else tooSteep++;
  }
}
console.log(
  `(e) treeline ${SC.SCATTER_V1.treelineM} m, box height ${hMin.toFixed(0)}..${hMax.toFixed(0)} m: ` +
    `qualifies ${qualifies}/${NX * NZ}, above treeline ${aboveLine}, dry ${tooDry}, steep ${tooSteep}`
);
