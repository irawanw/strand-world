/* probe_veg_shore.mjs - why does shore_fly.png
 * still show two black slivers on the sand after grass density was gated on the
 * splat's sand weight? Three questions, one run:
 *
 *   drawnGrass - the grass density the GPU actually reads, i.e. the FOUR-CORNER
 *                bilinear over an 8 m patch that world/scatter/grass.ts stores, not
 *                the point rule. A grassy corner inland can carry density across a
 *                beach narrower than the patch, so this is what the eye sees.
 *   rock       - the rock density at the sample point itself (rocks are placed per
 *                candidate, so this one has no smear - a rock here is a real rock).
 *   both       - counted against terrain.frag's OWN painted sand band, transcribed:
 *                grassOnPainted / rockOnPainted are the samples where something
 *                stands on painted sand, and maxBleedM is how far past the painted
 *                edge the drawn grass still reaches.
 *   price      - the cost of cutsAt and queryAt per call, to see whether the density
 *                can be stored per grid texel (gridN^2 queries a patch) instead of
 *                four corners without breaking the per-frame patch budget.
 *
 * Run: node tools/probe_veg_shore.mjs [seed]
 */
import { loadProbe } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { height, fields, WV, MT, SP, GC, GR, FL } = await loadProbe({
  seed: SEED,
  modules: {
    MT: '/src/config/materials.ts',
    SP: '/src/world/materials/splat.ts',
    GC: '/src/config/grass.ts',
    GR: '/src/world/scatter/grass.ts',
    FL: '/src/world/scatter/flora.ts'
  }
});

const sea = WV.WATER_V1.seaLevelM;
const shore = WV.WATER_V1.shore;
const probe = { height, fields, seaLevelM: sea };
const rocks = FL.createRockScatter(SEED, 1, [{ acrossM: 0.4, heightM: 0.2 }], probe);
const SAND = MT.MAT_LAYER.sand;
const cfg = GC.GRASS_V1;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The point rule, with the shore ramp: what one patch CORNER stores. */
function cornerGrass(x, z) {
  const q = SP.queryAt(height, fields, x, z);
  const ramp = smooth(shore.vegFootM, shore.vegTopM, height.heightAt(x, z) - sea);
  return ramp * GR.densityAtQuery(q, SP.splatWeights(q), cfg.grass);
}

/** What the vertex shader reads at (x, z): the LINEAR filter over patch corners. */
function drawnGrass(x, z) {
  const pm = cfg.patchM;
  const ix = Math.floor(x / pm);
  const iz = Math.floor(z / pm);
  const u = (x - ix * pm) / pm;
  const v = (z - iz * pm) / pm;
  const c00 = cornerGrass(ix * pm, iz * pm);
  const c10 = cornerGrass((ix + 1) * pm, iz * pm);
  const c01 = cornerGrass(ix * pm, (iz + 1) * pm);
  const c11 = cornerGrass((ix + 1) * pm, (iz + 1) * pm);
  return c00 * (1 - u) * (1 - v) + c10 * u * (1 - v) + c01 * (1 - u) * v + c11 * u * v;
}

/** terrain.frag.glsl's sand band, transcribed (the same three terms). */
function sandPaint(x, z) {
  const q = SP.queryAt(height, fields, x, z);
  const y = height.heightAt(x, z);
  const slope = 1 - Math.cos((q.slopeDeg * Math.PI) / 180);
  const sandW = SP.splatWeights(q).find((e) => e.layer === SAND)?.weight ?? 0;
  // The band's edge jitter is a value-noise field in the shader; its mid value is
  // enough here, because the probe asks "is this sample painted sand", not "where
  // exactly is the edge".
  const jitter = shore.sandEdgeJitterM * 0.5;
  return (
    (1 - smooth(shore.sandFootM, shore.sandTopM, y - sea + jitter)) *
    (1 - smooth(shore.slopeFoot, shore.slopeTop, slope)) *
    smooth(shore.sandGateFoot, shore.sandGateTop, sandW)
  );
}

const [cx, cz] = [-2950, -700]; // the shore_fly / sea_shore eye
const HALF = 60; // metres each way: roughly the frame's ground footprint
const STEP = 1; // metres
const DENS = 0.02; // below this no blade survives the density draw anyway

let n = 0;
let painted = 0;
let grassOn = 0;
let rockOn = 0;
let bleedGrass = 0;
let bleedRock = 0;
for (let x = cx - HALF; x <= cx + HALF; x += STEP) {
  for (let z = cz - HALF; z <= cz + HALF; z += STEP) {
    const p = sandPaint(x, z);
    const g = drawnGrass(x, z);
    const r = rocks.densityAt(x, z);
    n++;
    if (p > 0.5) painted++;
    if (g > DENS) grassOn++;
    if (r > DENS) rockOn++;
    if (p > 0.5 && g > DENS) bleedGrass++;
    if (p > 0.5 && r > DENS) bleedRock++;
  }
}
// How far past the painted edge the drawn grass still reaches, along lines through
// the eye: the smear the eye reads as a shadow on bare sand.
let maxBleed = 0;
for (let z = cz - 20; z <= cz + 20; z += 5) {
  let lastPainted = null;
  for (let x = cx - HALF; x <= cx + HALF; x += STEP) {
    if (sandPaint(x, z) > 0.5) lastPainted = x;
    else if (lastPainted !== null && drawnGrass(x, z) > DENS) {
      maxBleed = Math.max(maxBleed, x - lastPainted);
      lastPainted = null;
    }
  }
}
const pct = (k) => `${((100 * k) / n).toFixed(2)}%`;
console.log(
  `samples=${n} paintedSand=${pct(painted)} drawnGrass=${pct(grassOn)} rock=${pct(rockOn)} ` +
    `grassOnPainted=${pct(bleedGrass)} rockOnPainted=${pct(bleedRock)} maxBleedM=${maxBleed.toFixed(1)}`
);

// --- price of the two field calls, so a per-texel density grid can be costed
const cuts = new Float32Array(3);
const N = 20000;
let t0 = performance.now();
for (let i = 0; i < N; i++) height.cutsAt(cx + i * 0.37, cz + i * 0.11, cuts, 0);
const tCuts = (performance.now() - t0) / N;
t0 = performance.now();
for (let i = 0; i < N; i++) SP.queryAt(height, fields, cx + i * 0.37, cz + i * 0.11);
const tQuery = (performance.now() - t0) / N;
const g2 = cfg.gridN * cfg.gridN;
console.log(
  `cutsAt=${(tCuts * 1000).toFixed(2)}us queryAt=${(tQuery * 1000).toFixed(2)}us | ` +
    `density per patch: 4 corners ${(4 * tQuery * 1000).toFixed(0)}us, ${g2} texels ${(
      g2 *
      tQuery
    ).toFixed(2)}ms (patch also costs ${g2} cutsAt = ${(g2 * tCuts).toFixed(2)}ms)`
);
