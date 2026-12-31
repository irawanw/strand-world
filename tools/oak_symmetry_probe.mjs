/* oak_symmetry_probe.mjs - E1 (OAK3-5e): measure the SOTM crown's rotational symmetry
 * headless, in 0.5 s, so row values can be tried before a 3-seed shot round.
 *
 * Two numbers the planner asked for:
 *  - sector CV: the crown silhouette radius in 16 azimuth sectors (top view). A solid of
 *    revolution has CV ~0; a real oak has lopsided lobes (ref10).
 *  - L/R ratio: the max crown half-width on the +X vs -X side of the front view.
 * Both are measured on the SAME nodes the lab draws (placeLeaves anchors), imported through
 * Node's type stripping, so the probe cannot drift from the shipped grow.
 *
 * Usage: node --experimental-strip-types --import ./tools/tsResolve.mjs \
 *        tools/oak_symmetry_probe.mjs [seed ...]   (default 1 2 3)
 * Writes nothing. How to change safely: read-only; SOTM_ROW_V1 stays the source of truth. */
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { placeLeaves } from '../src/render/veg/tree/leaves.ts';

const seeds = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n));
const list = seeds.length ? seeds : [1, 2, 3];
const row = SOTM_ROW_V1;
const N = 16;
const split = row.envelope.splitFrac * row.envelope.heightM;

function cv(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  const v = a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length;
  return m > 0 ? Math.sqrt(v) / m : 0;
}

for (const seed of list) {
  const t0 = Date.now();
  const g = growTo(row, seed);
  const grownMs = Date.now() - t0;
  const placed = placeLeaves(g.sk, g.radii, g.sf, row.leaf, seed);
  const items = placed.items;
  const sectorR = new Array(N).fill(0);
  let lr = 0, ll = 0, top = -Infinity, dxSum = 0, dzSum = 0;
  for (const it of items) {
    const [x, y, z] = it.p;
    const r = Math.hypot(x, z);
    if (y < split) continue;
    top = Math.max(top, y);
    const s = Math.floor(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * N) % N;
    if (r > sectorR[s]) sectorR[s] = r;
    if (x > lr) lr = x;
    if (-x > ll) ll = -x;
    dxSum += x; dzSum += z;
  }
  const cs = dxSum / items.length, cz = dzSum / items.length;
  console.log(`seed ${seed}  grow ${grownMs} ms  leaves ${items.length}  sector CV ${cv(sectorR).toFixed(3)}` +
    `  L/R ${(lr / Math.max(0.01, ll)).toFixed(3)}  centroid (${cs.toFixed(2)},${cz.toFixed(2)})`);
  console.log(`  sector R: ${sectorR.map((v) => v.toFixed(1)).join(' ')}`);
}
