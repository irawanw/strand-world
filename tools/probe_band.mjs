/* probe_band.mjs (throwaway) - the black speckled band along the waterline in
 * cams C/D survives every GPU paint kill bit (?off=112) and is finite (dbg=47 shows
 * it in the ALBEDO), so it is the CPU splat itself. This walks the shore in front of
 * cam C (-1653,-4188 looking +X) at 2 m steps and prints what the rule table picks
 * and why: height above sea, slope, curvature, moisture, winner layer id.
 * Run: node tools/probe_band.mjs [seed]   (CPU only - allowed on this box) */
import { loadProbe } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { height: field, fields, MT, SP, TJ } = await loadProbe({
  seed: SEED,
  modules: {
    MT: '/src/config/materials.ts',
    SP: '/src/world/materials/splat.ts',
    TJ: '/src/workers/terrainJob.ts'
  }
});

const cz = -4188;
// 2 m central differences on EACH cut: the normal bake differs the cut lattice,
// so a DEM staircase step shows as a slope spike in one cut but not another.
for (let x = -1710; x <= -1670; x += 2) {
  const parts = [];
  for (let c = 0; c < 3; c++) {
    const dxd = (field.heightAt(x + 1, cz, c) - field.heightAt(x - 1, cz, c)) / 2;
    const dzd = (field.heightAt(x, cz + 1, c) - field.heightAt(x, cz - 1, c)) / 2;
    const sl = (Math.atan(Math.hypot(dxd, dzd)) * 180) / Math.PI;
    parts.push(`c${c}=${sl.toFixed(0)}deg/h${field.heightAt(x, cz, c).toFixed(2)}`);
  }
  const q = SP.queryAt(field, fields, x, cz);
  const w = SP.splatWeights(q);
  const top = w.map((l) => `${MT.MATERIALS_V1[l.layer].id}:${l.weight.toFixed(2)}`).join(' ');
  console.log(`x=${x} ${parts.join(' ')} ruleSlope=${q.slopeDeg.toFixed(1)} moist=${q.moisture.toFixed(2)} | ${top}`);
}

// run the REAL chunk bake (terrainJob.computeChunk) for the chunk holding the
// crossing and print the own (xy) and parent (zw) baked normal slopes at the waterline
// texel and along the rim rows - the GPU reads zw there (uEdgeBlend +1).
const X0 = -1536, Z0 = -4224, STEP = 2, N = 65;
const res = TJ.computeChunk(
  { seed: SEED, key: 'probe', level: 0, rect: { x0: X0, z0: Z0, step: STEP, n: N } },
  field
);
if (!res) throw new Error('bake aborted');
const slopeOf = (raw) => {
  const nx = TJ.decodeNormal(raw[0]), nz = TJ.decodeNormal(raw[1]);
  return (Math.atan(Math.hypot(nx, nz) / Math.sqrt(Math.max(1e-9, 1 - nx * nx - nz * nz))) * 180) / Math.PI;
};
const texel = (cut, i, j) => {
  const t = res.normals[cut];
  const k = (j * N + i) * 4;
  return [slopeOf([t[k], t[k + 1]]), slopeOf([t[k + 2], t[k + 3]])];
};
const ci = Math.round((-1602 - X0) / STEP), cj = Math.round((-4188 - Z0) / STEP);
// Scan the whole chunk: where is the zw (parent) slope biggest, and does it differ
// from own? A rim/morph crease shows as zw >> own near tile edges.
for (const c of [0, 2]) {
  let worst = { s: -1 };
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const [ownS, zwS] = texel(c, i, j);
      if (zwS > worst.s) worst = { s: zwS, i, j, ownS };
    }
  console.log(`cut${c} max zw slope ${worst.s.toFixed(0)}deg at i=${worst.i} j=${worst.j} (own ${worst.ownS.toFixed(0)}, world x=${X0 + worst.i * STEP} z=${Z0 + worst.j * STEP})`);
}
for (const [label, i, j] of [['cross', ci, cj], ['rim-i0', 0, cj], ['rim-i64', 64, cj], ['rim-j0', ci, 0], ['rim-j64', ci, 64]]) {
  const rows = [0, 1, 2].map((c) => texel(c, i, j));
  console.log(`${label} i=${i} j=${j} slope(own,zw) full=${rows[0].map((v) => v.toFixed(0))} mid=${rows[1].map((v) => v.toFixed(0))} low=${rows[2].map((v) => v.toFixed(0))}`);
}
