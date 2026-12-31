/* scan_tree.mjs (V1b) - throwaway: where do the TREE rules actually fire, on the
 * real field (seed 7 + the Iceland DEM window the mesh bakes), and which species
 * wins there? PLAN V1b wants a `veg_grove` camera inside a stand and `vista` to
 * show trees on far slopes, so this ranks spots by density x grove mask, counts the
 * instances the core would place in the 120 m the camera resolves, and prints the
 * species histogram plus the ground height the pose needs (the bug scan_veg.mjs
 * documented: a guessed `y` puts the camera inside a slope).
 * Run: node tools/scan_tree.mjs [seed] [--at=x,z] [--r=1200] [--step=40] */
import { loadProbe, forEachNear } from './lib/ssrProbe.mjs';

const argv = process.argv.slice(2);
const SEED = Number(argv.find((a) => !a.startsWith('--')) ?? 7);
const at = argv.find((a) => a.startsWith('--at='));
const R = Number((argv.find((a) => a.startsWith('--r=')) ?? '--r=1200').slice(4));
const STEP = Number((argv.find((a) => a.startsWith('--step=')) ?? '--step=40').slice(7));
// The default window is the meadow the grass/shrub cameras already stand in, so the
// grove shot reads against shots we know.
//
// `--ring=x,z` prints the ground and the tree count on a 50 m grid around a point:
// the far silhouette camera needs a vantage that is HIGHER than the stand it looks
// at, which is not something a density ranking tells you.
const ring = argv.find((a) => a.startsWith('--ring='));
const cx = at ? Number(at.slice(5).split(',')[0]) : -2150;
const cz = at ? Number(at.slice(5).split(',')[1]) : 5230;

const { height, probe, SC, SK, SR, TR } = await loadProbe({
  seed: SEED,
  modules: {
    SC: '/src/config/scatter.ts',
    SK: '/src/config/scatterKinds.ts',
    SR: '/src/world/scatter/scatter.ts',
    TR: '/src/world/scatter/trees.ts'
  }
});
const cfg = SC.SCATTER_V1.tree;
const PER = TR.TREE_VARIANTS_PER_SPECIES;
// Placeholder sizes at the order of the real ez-tree bake (birch, pine, broadleaf,
// two each): they only move the sink and the crumb gate here.
const sizes = [7.5, 6.8, 15.5, 16.5, 9.8, 9.2].map((h, i) => ({
  heightM: h,
  acrossM: i < 2 ? h * 0.45 : i < 4 ? h * 0.42 : h * 1.1
}));
const tree = TR.createTreeScatter(SEED, sizes.length, sizes, probe);

/** Instances the core places in every cell whose centre is within `r`, with the
 * species histogram and the nearest trunk. */
function countNear(x, z, r) {
  const cellM = cfg.cellM;
  const out = new Float32Array(cfg.maxPerCell * 12);
  let n = 0;
  let nearest = Infinity;
  const mix = new Array(SK.TREE_SPECIES.length).fill(0);
  for (let ix = Math.floor((x - r) / cellM); ix <= Math.floor((x + r) / cellM); ix++) {
    for (let iz = Math.floor((z - r) / cellM); iz <= Math.floor((z + r) / cellM); iz++) {
      const count = tree.generateCell(ix, iz, out, 0);
      forEachNear(out, count, x, z, r, (i, d) => {
        n++;
        mix[Math.floor((out[i * 12 + SR.I_MODEL] ?? 0) / PER)]++;
        if (d < nearest) nearest = d;
      });
    }
  }
  return { n, nearest, mix };
}

if (ring) {
  const [rx, rz] = ring.slice(7).split(',').map(Number);
  console.log(`ring around (${rx}, ${rz}), 50 m grid, trees within 120 m:`);
  for (let x = rx - 350; x <= rx + 350; x += 50) {
    const row = [];
    for (let z = rz - 350; z <= rz + 350; z += 50) {
      const c = countNear(x, z, 120);
      row.push(`${height.heightAt(x, z).toFixed(0)}|${c.n}`);
    }
    console.log(`  x ${x}: ${row.join('  ')}`);
  }
  process.exit(0);
}

const spots = [];
for (let x = cx - R; x <= cx + R; x += STEP) {
  for (let z = cz - R; z <= cz + R; z += STEP) {
    // densityAt ALREADY carries the grove mask and the shore ramp (scatter.ts).
    const d = tree.densityAt(x, z);
    if (d > 0.08) spots.push({ x, z, d });
  }
}
spots.sort((a, b) => b.d - a.d);
console.log(
  `seed ${SEED}: ${spots.length} spots with density > 0.08 over ${STEP} m ` +
    `in a ${2 * R} m window around (${cx}, ${cz}); treeline ${SC.SCATTER_V1.treelineM} m`
);
for (const sp of spots.slice(0, 14)) {
  const y = height.heightAt(sp.x, sp.z);
  const near = countNear(sp.x, sp.z, 120);
  // The same query the cell pays for: slope/moisture/curvature, and the species
  // shares those three numbers produce (`forestAt` needs the slope, hence the query).
  const sq = SR.splatQueryOf(probe, sp.x, sp.z);
  const suit = TR.treeSuitability(sq);
  console.log(
    `  (${sp.x}, ${sp.z}) y ${y.toFixed(1)} dens ${sp.d.toFixed(2)} ` +
      `grove ${tree.clusterMask(sp.x, sp.z).toFixed(2)} ` +
      `sl ${sq.slopeDeg.toFixed(0)} moist ${sq.moisture.toFixed(2)} cur ${sq.curvature.toFixed(2)} ` +
      `shares ${suit.shares.map((s) => s.toFixed(2)).join('/')} ` +
      `| trees/120m ${near.n} nearest ${near.nearest === Infinity ? '-' : near.nearest.toFixed(1)} m ` +
      `mix ${near.mix.join('/')}`
  );
}

// Broadleaf stops at treelineM - 140, and the meadow this window centres on sits
// above that line. So the same grid also answers "where does the THIRD species
// actually occur": a species no shot shows is a species nobody can review.
const low = [];
for (let x = cx - R; x <= cx + R; x += STEP) {
  for (let z = cz - R; z <= cz + R; z += STEP) {
    const sq = SR.splatQueryOf(probe, x, z);
    const s = TR.treeSuitability(sq).shares[2] ?? 0;
    if (s > 0.15) low.push({ x, z, s, y: height.heightAt(x, z) });
  }
}
low.sort((a, b) => b.s - a.s);
console.log(`broadleaf share > 0.15 at ${low.length} of the grid points:`);
for (const sp of low.slice(0, 6)) {
  const near = countNear(sp.x, sp.z, 120);
  console.log(
    `  (${sp.x}, ${sp.z}) y ${sp.y.toFixed(1)} broadleaf ${sp.s.toFixed(2)} ` +
      `| trees/120m ${near.n} mix ${near.mix.join('/')}`
  );
}

// The species histogram over the whole window: the shot is only a fair test of the
// species rules if more than one species actually occurs on this seed.
const all = countNear(cx, cz, R);
console.log(
  `window total: ${all.n} trees, mix per species ${SK.TREE_SPECIES.join('/')}: ${all.mix.join('/')}`
);
