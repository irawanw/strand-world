/* probe_moss.mjs (PV-b) - throwaway: where do the GRASS and MOSS rules actually
 * fire near the vegetation cameras, on the REAL field (seed 7 + the Iceland DEM
 * window the mesh bakes)? The moss kind rides the forest_floor weight, and the
 * eye check needs a camera that has some, so this names the spot.
 * Run: node tools/probe_moss.mjs [seed]   (picks App.ts POSES veg_moss) */
import { loadProbe } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);

const { height, probe, SM, GM, GV, MV, WV } = await loadProbe({
  seed: SEED,
  modules: {
    SM: '/src/world/materials/splat.ts',
    GM: '/src/world/scatter/grass.ts',
    GV: '/src/config/grass.ts',
    MV: '/src/config/materials.ts'
  }
});
const names = MV.MATERIALS_V1.map((m) => m.id);
const cfg = GV.GRASS_V1;

const SH = WV.WATER_V1.shore;
/** The shore ramp (R1d): the CPU rule world/scatter/grass.ts applies to a patch's
 * corners, so this probe says 0 exactly where the field does. */
function shoreGate(y) {
  const t = Math.min(
    Math.max((y - probe.seaLevelM - SH.vegFootM) / (SH.vegTopM - SH.vegFootM), 0),
    1
  );
  return t * t * (3 - 2 * t);
}
function at(x, z) {
  const q = SM.queryAt(height, probe.fields, x, z);
  const w = SM.splatWeights(q);
  const y = height.heightAt(x, z);
  const shore = shoreGate(y);
  return {
    y,
    shore,
    slope: q.slopeDeg,
    top: w.map((v) => `${names[v.layer]}:${v.weight.toFixed(2)}`).join(' '),
    g: shore * GM.densityAtQuery(q, w, cfg.grass),
    m: shore * GM.densityAtQuery(q, w, cfg.moss)
  };
}

const [cx, cz] = [-2000, 5250]; // the veg_walk eye
console.log('veg_walk centre', JSON.stringify(at(cx, cz)));
let bestM = { m: -1 };
let bestG = { g: -1 };
let wet = 0;
let steep = 0;
let n = 0;
for (let x = cx - 400; x <= cx + 400; x += 25) {
  for (let z = cz - 400; z <= cz + 400; z += 25) {
    const r = at(x, z);
    n++;
    if (r.shore === 0) wet++;
    else if (r.slope > cfg.grass.slopeMaxDeg) steep++;
    if (r.m > bestM.m) bestM = { ...r, x, z };
    if (r.g > bestG.g) bestG = { ...r, x, z };
  }
}
console.log(
  `${n} samples: ${wet} under sea, ${steep} steeper than ${cfg.grass.slopeMaxDeg} deg`
);
console.log('best moss', JSON.stringify(bestM));
console.log('best grass', JSON.stringify(bestG));

// The patch the eye stands in, as the system builds it: the gate wants the
// ground hidden within 20 m, so print the census (blades/m^2, cover index).
const means = new Float32Array(MV.MATERIALS_V1.length * 3);
for (let l = 0; l < means.length; l++) means.fill(0.3, l * 3, l * 3 + 3);
const pm = cfg.patchM;
const t0 = performance.now();
for (let k = 0; k < 50; k++) GM.buildPatch(probe, Math.floor(cx / pm), Math.floor(cz / pm), means, cfg);
const per = (performance.now() - t0) / 50;
const p = GM.buildPatch(probe, Math.floor(cx / pm), Math.floor(cz / pm), means, cfg);
const cen = GM.censusAt(p, cx, cz, cfg, cfg.grass, cfg.grass.tiers[0].blades, {
  density: 0,
  bladesPerM2: 0,
  meanHeightM: 0,
  coverIndex: 0
});
console.log(
  `buildPatch ${per.toFixed(3)} ms; eye patch census: density ${cen.density.toFixed(2)}, ` +
    `${cen.bladesPerM2.toFixed(1)} blades/m^2, mean h ${cen.meanHeightM.toFixed(3)} m, ` +
    `cover ${cen.coverIndex.toFixed(2)}`
);

// argv 3/4 = an extra spot (the veg_moss camera): its weights and the census of
// both kinds in the patch it stands in. The moss tufts only fire on
// forest_floor, so this is the number the pose has to earn.
if (process.argv[3] !== undefined) {
  const mx = Number(process.argv[3]);
  const mz = Number(process.argv[4]);
  const blank = () => ({ density: 0, bladesPerM2: 0, meanHeightM: 0, coverIndex: 0 });
  const mp = GM.buildPatch(probe, Math.floor(mx / pm), Math.floor(mz / pm), means, cfg);
  const gc = GM.censusAt(mp, mx, mz, cfg, cfg.grass, cfg.grass.tiers[0].blades, blank());
  const mc = GM.censusAt(mp, mx, mz, cfg, cfg.moss, cfg.moss.tiers[0].blades, blank());
  console.log(
    `spot ${mx} ${mz} ${JSON.stringify(at(mx, mz))} | grass ${gc.density.toFixed(2)}/` +
      `${gc.bladesPerM2.toFixed(0)} per m2 cover ${gc.coverIndex.toFixed(2)} | moss ` +
      `${mc.density.toFixed(2)}/${mc.bladesPerM2.toFixed(0)} per m2 cover ${mc.coverIndex.toFixed(2)}`
  );
}
