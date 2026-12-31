/* probe_tree_slope.mjs - why is a hillside bare?
 *
 * Walks the ground along the view ray of a pose and prints, every 20 m, every
 * number the tree rule can die on: altitude vs the species treeline, moisture,
 * slope, curvature (shelter), the grove/cluster mask, the suitability product,
 * what `generateCell` actually places in that cell, and the renderer's own draw
 * limit. The last column names the DOMINANT limiter, which is the answer the
 * tracker needs - "no trees there" is only useful once you know which gate.
 *
 * Usage: node tools/probe_tree_slope.mjs [poseName]   (default veg_grove_far)
 * Needs dist/ or public/ assets (the DEM bake); run from the repo root.
 * Throwaway diagnostic - keep it while the treeline is being tuned.
 */
import * as THREE from 'three';
import { loadProbe } from './lib/ssrProbe.mjs';

const { height, probe, SR, TR, SP, SC, MT } = await loadProbe({
  seed: 7,
  modules: {
    SR: '/src/world/scatter/scatter.ts',
    TR: '/src/world/scatter/trees.ts',
    SP: '/src/world/materials/splat.ts',
    SC: '/src/config/scatter.ts',
    MT: '/src/config/materials.ts'
  }
});

/* The poses, copied from src/app/App.ts (the same numbers the shot harness
 * uses). Yaw is a three.js camera rotation.y, so the forward direction comes
 * out of three itself rather than from a hand-derived sign. */
const POSES = {
  veg_grove_far: { x: 500, z: 130, yaw: 3.93 },
  veg_grove: { x: 850, z: 480, yaw: 5.5 },
};
const pose = POSES[process.argv[2] ?? 'veg_grove_far'] ?? POSES.veg_grove_far;
const cam = new THREE.PerspectiveCamera();
cam.rotation.order = 'YXZ';
cam.rotation.y = pose.yaw;
const dir = cam.getWorldDirection(new THREE.Vector3());
const fx = dir.x;
const fz = dir.z;

const SEED = 7;
const cfg = SC.SCATTER_V1.tree;
const sizes = [7.5, 6.8, 15.5, 16.5, 9.8, 9.2].map((h, i) => ({
  heightM: h,
  acrossM: i < 2 ? h * 0.45 : i < 4 ? h * 0.42 : h * 1.1,
}));
const tree = TR.createTreeScatter(SEED, sizes.length, sizes, probe);
const out = new Float32Array(cfg.maxPerCell * 40);

// The species treelines, so the limiter column can name a number.
const lines = Object.entries(SC.SCATTER_V1.treeSpecies).map(([k, v]) => [
  k,
  SC.SCATTER_V1.treelineM + v.altOffsetM,
]);
console.log(
  `treelineM ${SC.SCATTER_V1.treelineM} + species offsets: ` +
    lines.map(([k, m]) => `${k} ${m}`).join(', ') +
    ` | tree.drawM ${cfg.drawM} lodM ${cfg.lodM} cellM ${cfg.cellM} maxPerCell ${cfg.maxPerCell}`,
);
console.log(
  `pose ${process.argv[2] ?? 'veg_grove_far'} at (${pose.x}, ${pose.z}) forward (${fx.toFixed(2)}, ${fz.toFixed(2)})\n`,
);
console.log('  d     x      z     h.m  slope  moist  curv  top layer    mask  suit  placed  limiter');
const tally = new Map();
for (let d = 20; d <= 1800; d += 20) {
  const x = pose.x + fx * d;
  const z = pose.z + fz * d;
  const q = SR.splatQueryOf(probe, x, z);
  const h = height.heightAt(x, z);
  const su = TR.treeSuitability(q);
  const n = tree.generateCell(Math.floor(x / cfg.cellM), Math.floor(z / cfg.cellM), out, 0);
  const mask = tree.clusterMask(x, z);
  // Which gate is the binding one: the smallest factor (each in 0..1).
  const altLine = Math.max(...lines.map(([, m]) => m));
  const alt = 1 - Math.min(1, Math.max(0, (h - (altLine - 120)) / 120));
  const slopeOk = 1 - Math.min(1, Math.max(0, (q.slopeDeg - 22) / 8));
  const wet = Math.min(1, q.moisture / 0.28);
  const dist = 1 - Math.min(1, Math.max(0, (d - cfg.drawM) / 40));
  const factors = { altitude: alt, moisture: wet, slope: slopeOk, groveMask: mask, drawDist: dist };
  let worst = 'placed?';
  let worstV = 2;
  for (const [k, v] of Object.entries(factors)) {
    if (v < worstV) {
      worstV = v;
      worst = k;
    }
  }
  const key = su.total <= 0 ? `suit0/${worst}` : n > 0 ? 'placed' : worst;
  tally.set(key, (tally.get(key) ?? 0) + 1);
  if (d % 60 !== 0) continue;
  console.log(
    `${String(d).padStart(4)} ${x.toFixed(0).padStart(6)} ${z.toFixed(0).padStart(6)} ` +
      `${h.toFixed(1).padStart(6)} ${q.slopeDeg.toFixed(1).padStart(5)} ${q.moisture.toFixed(2).padStart(5)} ` +
      `${q.curvature.toFixed(2).padStart(5)}  ${layer(SP, q)}      ${mask.toFixed(2)}  ${su.total.toFixed(2)}  ` +
      `${String(n).padStart(5)}  ${worst}=${worstV.toFixed(2)}`,
  );
}
console.log('\nsamples per outcome:', [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));

/** The two strongest splat layers at the query, as "id=weight" pairs. */
function layer(SPmod, q) {
  const ids = MT.MATERIALS_V1.map((m) => m.id);
  return SPmod
    .splatWeights(q)
    .slice(0, 2)
    .map((l) => `${ids[l.layer]}=${l.weight.toFixed(2)}`)
    .join(' ');
}
