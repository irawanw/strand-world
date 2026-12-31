// hab_drift.mjs - count the SHRUB DRIFT the composition places, before and after
// (docs/G13_HABITAT.md 5, H5c).
//
// Why: the gate for the shrub role is "dry sunny convex ground, clustered 3-12 per
// drift, never in hollows", and neither half of that is readable from a screenshot
// alone. Two numbers answer it.
//  - CO-LOCATION: walk the frame, split the ground by the composition's own score
//    and average the density the KIND actually reads on each side. That is the
//    "role ground >= 2x open ground" gate, and it is measured on the ground rather
//    than on the counts because a shrub CELL is 8 m wide: a small square holds a
//    dozen cells, and a dozen cells is one draw of the lattice, not a rate.
//  - CLUSTERING: run the real placement and count single-linkage clumps (at two
//    links, because the lattice sets the yardstick too - see CLUSTER_LINK_M).
//
// It runs the REAL placement: `createBushScatter` + `generateCell`, the same two
// calls the veg worker makes, with the habitat lab armed the way the browser arms
// it. The bush kind draws ONE random for its model (it has no model rule), so the
// variant count cannot move a shrub - which is why a 1-variant scatter here places
// exactly what the game places.
//
// Usage:
//   node tools/hab_drift.mjs [--plot bushBench] [--lab 1] [--square 20] [--ring 30]
//                            [--link 3] [--probe 4] [--seed 7]
//     --lab 0  the SHIPPED placement (the lab never armed): the "before" column
//     --square N the box a drift is counted in. NOT the 10 m lab plot: a shrub cell
//              is cfg.bush.cellM (8 m) wide with maxPerCell candidates, so a 10 m
//              square holds two cells and can never hold a 3-12 clump. The lab plot
//              is where the CAMERA stands; this is the measuring frame.
//     --ring N metres of ground outside the square: the open ground of the gate
//     --link N single-linkage distance for a "clump" (run it twice, 3 and 6)
//     --probe N step in metres of the ground walk that measures the gate
//
// Invariants: nothing here writes to the world; it is a read of the placement. The
// lab is armed on purpose and the numbers printed with --lab 0 are the ones the
// shipped world has always had, so a change in that column means the identity rule
// was broken and the run is invalid.

import { loadHabWorld } from './habWorld.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};

const SEED = Number(arg('seed', '7'));
const PLOT = arg('plot', 'bushBench');
const LAB = arg('lab', '1') === '1';
const RING_M = Number(arg('ring', '30'));
const SQUARE = Number(arg('square', '20'));
/** Two shrubs this close are the same clump to a person standing next to them.
 * Printed at TWO links on purpose: the shrub cell is 8 m wide, so a 3 m yardstick
 * can only ever join candidates from ONE cell, and a clump number that depends on
 * the yardstick is not a measurement. */
const LINK = Number(arg('link', '3'));

const world = await loadHabWorld(SEED);
const { createServer } = await import('vite');
const srv = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const [flora, scatterMod, lab, labPlots, habitatRules, recordRules] = await Promise.all([
  srv.ssrLoadModule('/src/world/scatter/flora.ts'),
  srv.ssrLoadModule('/src/world/scatter/scatter.ts'),
  srv.ssrLoadModule('/src/config/habitatLab.ts'),
  srv.ssrLoadModule('/src/config/habitat/labPlots.ts'),
  srv.ssrLoadModule('/src/world/habitat/composition.ts'),
  srv.ssrLoadModule('/src/world/habitat/fieldRecord.ts')
]);
await srv.close();

lab.armHabitatLab(LAB, PLOT);
// the composition the armed lab answers with, or null: the ground-split gate only
// exists while the lab is open, and --lab 0 is the shipped column it is compared to.
const comp = lab.habitatLabComposition();
const habitatScore = habitatRules.habitatScore;
const fieldRecordAt = recordRules.fieldRecordAt;
// the preset by NAME, so the "before" column measures the same square: with the lab
// closed activeLabPlot() answers the default plot, which is not this one.
const plot = labPlots.LAB_PLOTS[PLOT];
const probe = {
  height: world.field,
  fields: new world.MaterialFields(world.seed, world.field),
  seaLevelM: world.WATER_V1.seaLevelM
};
const sizes = [{ heightM: 1, widthM: 1 }];
const kind = flora.createBushScatter(world.seed, 1, sizes, probe, world.SCATTER_V1.bush);
const cellM = world.SCATTER_V1.bush.cellM;

const half = SQUARE / 2 + RING_M + cellM;
const cx = plot.centreX;
const cz = plot.centreZ;
const keys = [];
for (let ix = Math.floor((cx - half) / cellM); ix <= Math.floor((cx + half) / cellM); ix++) {
  for (let iz = Math.floor((cz - half) / cellM); iz <= Math.floor((cz + half) / cellM); iz++) {
    keys.push(ix, iz);
  }
}

const scratch = new Float32Array((keys.length / 2) * world.SCATTER_V1.bush.maxPerCell * scatterMod.INSTANCE_STRIDE);
let total = 0;
for (let i = 0; i < keys.length; i += 2) {
  total += kind.generateCell(keys[i], keys[i + 1], scratch, total * scatterMod.INSTANCE_STRIDE);
}
const pts = [];
for (let o = 0; o < total * scatterMod.INSTANCE_STRIDE; o += scatterMod.INSTANCE_STRIDE) {
  pts.push({ x: scratch[o + scatterMod.I_X], z: scratch[o + scatterMod.I_Z] });
}

const splatAt = (x, z) => scatterMod.splatQueryOf(probe, x, z);
const inBox = (p) => Math.abs(p.x - cx) <= SQUARE / 2 && Math.abs(p.z - cz) <= SQUARE / 2;
const inPlot = (p) => Math.abs(p.x - cx) <= plot.plotEdgeM && Math.abs(p.z - cz) <= plot.plotEdgeM;
const box = pts.filter(inBox);
const ring = pts.filter((p) => !inBox(p));
const boxArea = SQUARE * SQUARE;
const ringArea = (SQUARE + 2 * RING_M) ** 2 - boxArea;
const per = (n, area) => (n / area).toFixed(4);

console.log(
  `plot ${PLOT} (${cx},${cz}), lab ${LAB ? 'OPEN' : 'closed (shipped)'}, seed ${SEED}, ` +
    `measuring ${SQUARE} m square + ${RING_M} m ring (${ringArea.toFixed(0)} m2 of open ground)`
);
const labSay = kind.kind.densityLab;
const say = labSay ? labSay(cx, cz, splatAt(cx, cz), kind.clusterMask(cx, cz)) : null;
console.log(
  `density the placement reads at the centre: ${kind.densityAt(cx, cz).toFixed(3)} ` +
    `(cluster mask there ${kind.clusterMask(cx, cz).toFixed(2)}, composition opinion ` +
    `${say === null ? 'none - the shipped rule answers' : say.toFixed(3)})`
);
if (comp) {
  /* The gate, measured on the GROUND and not on the counts: the shrub cell is 8 m
   * wide with `maxPerCell` candidates, so a 20 m square holds about twelve cells and
   * its shrub count is one small sample of the lattice, not a rate. So walk the frame
   * and split it by the composition's own score, then average the density the KIND
   * actually reads (shore, the cliff reject and the floored cluster mask all inside)
   * on each side. The counts below are still what the camera sees. */
  const PROBE_M = Number(arg('probe', '4'));
  const role = comp.layers.find((l) => l.slot === 'fieldBush');
  const frame = { sunFacingRad: comp.sunFacingRad };
  const NO_INDEX = { trail: null, rock: null };
  let roleSum = 0;
  let roleN = 0;
  let openSum = 0;
  let openN = 0;
  for (let x = cx - SQUARE / 2 - RING_M; x <= cx + SQUARE / 2 + RING_M; x += PROBE_M) {
    for (let z = cz - SQUARE / 2 - RING_M; z <= cz + SQUARE / 2 + RING_M; z += PROBE_M) {
      const rec = fieldRecordAt(probe.height, probe.fields, NO_INDEX, x, z, splatAt(x, z));
      const s = habitatScore(rec, role, frame);
      const d = kind.densityAt(x, z);
      if (s >= 0.5) {
        roleSum += d;
        roleN++;
      } else {
        openSum += d;
        openN++;
      }
    }
}
  const roleD = roleN ? roleSum / roleN : 0;
  const openD = openN ? openSum / openN : 0;
  console.log(
    `role ground (score >= 0.5) ${roleN} pts density ${roleD.toFixed(4)} vs ` +
      `${openN} open ${openD.toFixed(4)} = ${openD ? (roleD / openD).toFixed(2) : 'inf'}x ` +
      `${openD && roleD >= 2 * openD ? 'PASS' : 'FAIL'} (gate: >= 2x open ground)`
  );
}
console.log(
  `shrubs: ${box.length} in the square (${per(box.length, boxArea)}/m2, ${pts.filter(inPlot).length} of them ` +
    `in the ${2 * plot.plotEdgeM} m camera plot), ` +
    `${ring.length} in the ${RING_M} m ring (${per(ring.length, ringArea)}/m2) - ` +
    `what the frame holds; the ring carries the same brow, so this is not the gate`
);

// single-linkage clumps, so "3-12 per drift" is a count and not an impression
const link2 = LINK * LINK;
const seen = new Uint8Array(pts.length);
const clumps = [];
for (let i = 0; i < pts.length; i++) {
  if (seen[i]) continue;
  const stack = [i];
  const group = [i];
  seen[i] = 1;
  while (stack.length) {
    const j = stack.pop();
    for (let k = 0; k < pts.length; k++) {
      if (seen[k]) continue;
      const dx = pts[j].x - pts[k].x;
      const dz = pts[j].z - pts[k].z;
      if (dx * dx + dz * dz <= link2) {
        seen[k] = 1;
        group.push(k);
        stack.push(k);
      }
    }
  }
  clumps.push(group);
}
const inClumps = clumps
  .filter((g) => g.some((j) => inBox(pts[j])))
  .map((g) => g.length)
  .sort((a, b) => b - a);
const sized = inClumps.filter((n) => n >= 3 && n <= 12).length;
console.log(
  `clumps touching the square (single link ${LINK} m): ${inClumps.length}, ` +
    `sizes ${inClumps.slice(0, 10).join(',')}${inClumps.length > 10 ? ',...' : ''}`
);
console.log(`  3-12 per drift: ${sized}/${inClumps.length} clumps ${sized ? 'PASS' : 'FAIL'}`);
const lone = inClumps.filter((n) => n === 1).length;
console.log(`  lone shrubs: ${lone} (${inClumps.length ? ((lone / inClumps.length) * 100).toFixed(0) : 0}% of clumps)`);

/* Where the drift actually stands. The lab plot is where the CAMERA stands, so the
 * preset wants its centre on the thickest part of the drift, not on the square the
 * score scout happened to like - the scout ranks ground, this ranks shrubs. */
let best = { n: -1, x: cx, z: cz };
for (let x = cx - SQUARE / 2; x <= cx + SQUARE / 2; x += 1) {
  for (let z = cz - SQUARE / 2; z <= cz + SQUARE / 2; z += 1) {
    const k = pts.filter((p) => Math.abs(p.x - x) <= plot.plotEdgeM && Math.abs(p.z - z) <= plot.plotEdgeM).length;
    if (k > best.n) best = { n: k, x, z };
  }
}
console.log(
  `densest ${2 * plot.plotEdgeM} m window in the frame: (${best.x},${best.z}) holds ${best.n} shrubs ` +
    `- where the camera plot wants to stand`
);
