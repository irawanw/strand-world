/* probe_forest_floor.mjs - throwaway: find the forest_floor camera spot.
 * the review gate: >= 3 CONIFER (pine) trunks within 8 m, forest_floor splat
 * >= 0.8, walkable slope, and a trunk base that fits in a 1.6 m-eye, -35 deg
 * pitch frame. Scans a box around veg_grove with the REAL scatter + splat fields
 * (seed 7 + DEM), prints ranked candidates with a yaw aimed at the nearest pine.
 * Run: node tools/probe_forest_floor.mjs [x0 z0 nx nz]  (default 500 100 601 601)
 * Pure CPU, no build. Delete after the pose is accepted or keep for re-picking. */
import { loadProbe, treeSetup } from './lib/ssrProbe.mjs';

const SEED = 7;
const { height, probe, SM, SC, TR, MV } = await loadProbe({
  seed: SEED,
  modules: {
    SM: '/src/world/materials/splat.ts',
    SC: '/src/config/scatter.ts',
    TR: '/src/world/scatter/trees.ts',
    MV: '/src/config/materials.ts'
  }
});
const { cfg, tree } = treeSetup({ seed: SEED, SC, TR, probe });
const ffIdx = MV.MATERIALS_V1.findIndex((m) => m.id === 'forest_floor');
if (ffIdx < 0) throw new Error('no forest_floor material');

const [X0, Z0, NX, NZ] = [Number(process.argv[2] ?? 500), Number(process.argv[3] ?? 100), Number(process.argv[4] ?? 601), Number(process.argv[5] ?? 601)];
const STEP = 5;

/* Collect every placed tree once, bucketed by 8 m cells for the radius query. */
const CELL = 8;
const pines = [];
const out = new Float32Array(cfg.maxPerCell * 12 * 8);
const ix0 = Math.floor(X0 / cfg.cellM) - 2, ix1 = Math.floor((X0 + NX) / cfg.cellM) + 2;
const iz0 = Math.floor(Z0 / cfg.cellM) - 2, iz1 = Math.floor((Z0 + NZ) / cfg.cellM) + 2;
for (let ix = ix0; ix <= ix1; ix++) {
  for (let iz = iz0; iz <= iz1; iz++) {
    const n = tree.generateCell(ix, iz, out, 0);
    for (let i = 0; i < n; i++) {
      const model = out[i * 12 + 11];
      const species = Math.floor(model / TR.TREE_VARIANTS_PER_SPECIES);
      if (species !== 1) continue; // 0 birch, 1 pine, 2 broadleaf
      pines.push({ x: out[i * 12], z: out[i * 12 + 1], h: out[i * 12 + 2] });
    }
  }
}
const buckets = new Map();
for (const p of pines) {
  const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
  (buckets.get(k) ?? buckets.set(k, []).get(k)).push(p);
}
const pinesNear = (x, z) => {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  const near = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++) {
      const b = buckets.get(`${cx + dx},${cz + dz}`);
      if (!b) continue;
      for (const p of b) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d <= 8) near.push({ ...p, d });
      }
    }
  return near.sort((a, b) => a.d - b.d);
};

const cands = [];
for (let x = X0; x <= X0 + NX; x += STEP) {
  for (let z = Z0; z <= Z0 + NZ; z += STEP) {
    const q = SM.queryAt(height, probe.fields, x, z);
    const w = SM.splatWeights(q);
    const ff = w.find((l) => l.layer === ffIdx)?.weight ?? 0;
    if (ff < 0.8 || q.slopeDeg > 12) continue;
    const near = pinesNear(x, z);
    if (near.length < 3) continue;
    const t = near[0];
    const yaw = Math.atan2(t.x - x, t.z - z); // three.js yaw: +Z forward
    cands.push({ x, z, y: height.heightAt(x, z), ff, slope: q.slopeDeg, np: near.length, d0: t.d, yaw });
  }
}
cands.sort((a, b) => b.np - a.np || b.ff - a.ff || a.slope - b.slope);
console.log(`pines placed: ${pines.length}; candidates: ${cands.length}`);
for (const c of cands.slice(0, 12)) {
  console.log(
    `x ${c.x} z ${c.z} y ${c.y.toFixed(2)} ff ${c.ff.toFixed(2)} slope ${c.slope.toFixed(1)} pines8 ${c.np} d0 ${c.d0.toFixed(1)} yaw ${c.yaw.toFixed(3)}`
  );
}
