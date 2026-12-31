/* oak_leaf_pattern_probe.mjs - E2 (OAK3-5e): measure how REGULAR the leaf anchors are,
 * headless, so a "pattern" complaint can be tied to a number before a shot round.
 *
 *  - density CV: leaves per 0.5 m 3D cell inside the crown (a repeated cluster grid has a
 *    low CV; a mix of dead buds, weak shoots and uneven clusters has a higher one).
 *  - nearest-neighbour distance: mean and CV. Equal sprays at every tip give a tight
 *    histogram; unequal vigour and per-leaf rolls spread it.
 * Both are read from placeLeaves() - the same anchors the lab stamps - via Node type stripping.
 *
 * Usage: node --experimental-strip-types --import ./tools/tsResolve.mjs \
 *        tools/oak_leaf_pattern_probe.mjs [seed]  (default 4242)
 * Writes nothing. How to change safely: read-only; SOTM_ROW_V1.leaf stays the source of truth. */
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { placeLeaves } from '../src/render/veg/tree/leaves.ts';

const seed = Number(process.argv[2] ?? 4242) || 4242;
const row = SOTM_ROW_V1;
const g = growTo(row, seed);
const placed = placeLeaves(g.sk, g.radii, g.sf, row.leaf, seed);
const pts = placed.items.map((it) => it.p);

function stats(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return { mean: m, cv: m > 0 ? Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length) / m : 0 };
}

const cell = 0.5;
const bins = new Map();
const key = (p) => p.map((v) => Math.floor(v / cell)).join(',');
for (const p of pts) { const k = key(p); bins.set(k, (bins.get(k) ?? 0) + 1); }
const counts = [...bins.values()];
const dens = stats(counts);

// nearest neighbour on a strided sample (a full 55k x 55k scan is needless for a CV).
const grid = new Map();
for (const p of pts) { const k = key(p); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
const nn = [];
for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 3000))) {
  const p = pts[i], c = p.map((v) => Math.floor(v / cell));
  let best = Infinity;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
    const bucket = grid.get(`${c[0] + a},${c[1] + b},${c[2] + d}`) ?? [];
    for (const q of bucket) {
      if (q === p) continue;
      const dd = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (dd < best) best = dd;
    }
  }
  if (best < Infinity) nn.push(Math.sqrt(best));
}
const near = stats(nn);
console.log(`seed ${seed}  leaves ${pts.length}  tips ${placed.tips} nodes ${placed.nodes}` +
  `  cells ${bins.size}`);
console.log(`  density/cell mean ${dens.mean.toFixed(2)} CV ${dens.cv.toFixed(3)}` +
  `  NN mean ${near.mean.toFixed(3)} m CV ${near.cv.toFixed(3)}`);
