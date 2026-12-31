/* scan_bush.mjs (V1a) - throwaway: where do the SHRUB rules actually fire, on the
 * REAL field (seed 7 + the Iceland DEM window the mesh bakes)? PLAN V1a wants a
 * `veg_bush` camera at walk height on a meadow edge, so this ranks spots by the
 * density rule x the clump mask and then counts the instances the core would
 * actually place inside the 60 m the camera sees. Prints the ground height so the
 * pose gets a real `y` instead of a guess (the bug scan_veg.mjs documented).
 * Run: node tools/scan_bush.mjs [seed] [--at=x,z] [--r=600] [--step=25] */
import { loadProbe, forEachNear } from './lib/ssrProbe.mjs';

const argv = process.argv.slice(2);
const SEED = Number(argv.find((a) => !a.startsWith('--')) ?? 7);
const at = argv.find((a) => a.startsWith('--at='));
const R = Number((argv.find((a) => a.startsWith('--r=')) ?? '--r=600').slice(4));
const STEP = Number((argv.find((a) => a.startsWith('--step=')) ?? '--step=25').slice(7));
// The default window is the meadow the grass cameras already stand in (App.ts
// POSES veg_walk / veg_moss), so the shrub shot reads against shots we know.
const cx = at ? Number(at.slice(5).split(',')[0]) : -2150;
const cz = at ? Number(at.slice(5).split(',')[1]) : 5230;

const { height, probe, FL, SC } = await loadProbe({
  seed: SEED,
  modules: {
    FL: '/src/world/scatter/flora.ts',
    SC: '/src/config/scatter.ts'
  }
});
const cfg = SC.SCATTER_V1.bush;
// Four placeholder variants: the count is what the placement cares about, the
// sizes only move the sink/crumb gates, and this spot has no scans yet at boot.
const sizes = [0, 1, 2, 3].map(() => ({ heightM: 1, acrossM: 1 }));
const bush = FL.createBushScatter(SEED, 4, sizes, probe);

/** Instances the core would place in every 8 m cell whose centre is within `r`. */
function countNear(x, z, r) {
  const cellM = cfg.cellM;
  const out = new Float32Array(cfg.maxPerCell * 12);
  const r0 = Math.floor((x - r) / cellM);
  const r1 = Math.floor((x + r) / cellM);
  const c0 = Math.floor((z - r) / cellM);
  const c1 = Math.floor((z + r) / cellM);
  let n = 0;
  let nearest = Infinity;
  for (let ix = r0; ix <= r1; ix++) {
    for (let iz = c0; iz <= c1; iz++) {
      const count = bush.generateCell(ix, iz, out, 0);
      forEachNear(out, count, x, z, r, (_i, d) => {
        n++;
        if (d < nearest) nearest = d;
      });
    }
  }
  return { n, nearest };
}

const spots = [];
for (let x = cx - R; x <= cx + R; x += STEP) {
  for (let z = cz - R; z <= cz + R; z += STEP) {
    // densityAt ALREADY carries the clump mask and the shore ramp (scatter.ts);
    // the mask is printed separately so a clumped spot is visible in the table.
    const d = bush.densityAt(x, z);
    if (d > 0.05) spots.push({ x, z, d });
  }
}
spots.sort((a, b) => b.d - a.d);
console.log(`seed ${SEED}: ${spots.length} spots over ${STEP} m in a ${2 * R} m window`);
for (const sp of spots.slice(0, 12)) {
  const y = height.heightAt(sp.x, sp.z);
  const near = countNear(sp.x, sp.z, 60);
  const ahead = countNear(sp.x, sp.z + 30, 60);
  console.log(
    `  (${sp.x}, ${sp.z}) y ${y.toFixed(2)} ` +
      `dens ${sp.d.toFixed(2)} clump ${bush.clusterMask(sp.x, sp.z).toFixed(2)} ` +
      `shrubs/60m ${near.n} nearest ${near.nearest === Infinity ? '-' : near.nearest.toFixed(1)} m ` +
      `at 30 m on ${ahead.n}`
  );
}

// The brief wants a MEADOW EDGE, not the middle of a thicket: rank the spots that
// sit on the clump gradient (mask mid) by how much they thin out 60 m ahead.
const edges = spots
  .filter((sp) => bush.clusterMask(sp.x, sp.z) > 0.55 && bush.clusterMask(sp.x, sp.z) < 0.85)
  .map((sp) => {
    const here = countNear(sp.x, sp.z, 40);
    const ahead = countNear(sp.x, sp.z + 60, 40);
    return { ...sp, here: here.n, ahead: ahead.n, nearest: here.nearest };
  })
  .filter((sp) => sp.here >= 20)
  .sort((a, b) => b.here - b.ahead - (a.here - a.ahead));
console.log('group edges (dense here, thinning 60 m north):');
for (const sp of edges.slice(0, 8)) {
  const y = height.heightAt(sp.x, sp.z);
  console.log(
    `  (${sp.x}, ${sp.z}) y ${y.toFixed(2)} clump ${bush.clusterMask(sp.x, sp.z).toFixed(2)} ` +
      `here ${sp.here} /40m ahead ${sp.ahead} nearest ${sp.nearest.toFixed(1)} m`
  );
}
