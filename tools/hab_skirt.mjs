/* hab_skirt.mjs - the H4 gate: do flowers thicken around a rock?
 * (docs/G13_HABITAT.md 4 H4)
 *
 * Purpose: H4's Accept is "flowers within 1.5 m of a rock at >= 2x open-ground
 * density". This measures it with the WORLD, not with a guess. The rocks come
 * from the same `createRockScatter` the renderer streams; the flowers come from
 * `forbDensityAt`, the number the forb bake multiplies; the ring comes from the
 * pure functions the game calls - `skirtInfluence` and `skirtForbMul` - fed the
 * composition's own `rockSkirt` numbers. So "with skirt" is what the lab paints
 * now and "without" is what it painted before H4.
 *
 * Because the ring is feathered (the no-pop rule), the mean multiplier across it
 * is smaller than `flowerGain`, so the tool prints the density-weighted mean ring
 * weight and the gain that would put the ring mean at 2x. That number belongs in
 * the composition and docs/TUNING.md, never in this file.
 *
 * Node only: src/world is pure data, and the loader is tools/habWorld.mjs, so any
 * box runs it - no Chrome, no WebGL. It is a scout: keep it under a minute.
 *
 * Usage:
 *   node tools/hab_skirt.mjs [--plot rockBench] [--centre x,z] [--half 5]
 *                            [--seed 7] [--cell 1] [--gain 3]
 * `--plot` takes the centre and size from the lab preset and the ring from the
 * composition that preset wears; `--centre` and `--gain` override for a probe.
 *
 * How to change safely: the rock model COUNT and SIZE do not move a placement -
 * `generateCell` draws one rng number for the model either way, and the size only
 * feeds the sink and the crumb floor - so the nominal single model here places
 * rocks exactly where the game does. If that stops being true, re-read
 * `generateCell` before quoting these numbers. */
import { loadHabWorld, rockProbe } from './habWorld.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const plotName = arg('plot', 'meadowSlope');
const seed = Number(arg('seed', 7));
const cellM = Number(arg('cell', 1));
const gainArg = arg('gain', '');

const world = await loadHabWorld(seed);
const { queryAt, splatWeights, createRockScatter, forbDensityAt, SCATTER_V1, FORBS_V1 } = world;
const plot = world.LAB_PLOTS[plotName];
if (!plot) throw new Error(`no lab plot named ${plotName}`);
const compName = plot.compositionName ?? plotName;
const comp = world.HABITAT_COMPOSITIONS[compName];
if (!comp) throw new Error(`plot ${plotName} wears no composition named ${compName}`);
const ring = comp.rockSkirt;
const gain = gainArg === '' ? ring.flowerGain : Number(gainArg);
const [cx, cz] = arg('centre', `${plot.centreX},${plot.centreZ}`).split(',').map(Number);
const half = Number(arg('half', plot.sizeM / 2));

const cfg = SCATTER_V1.rock;
const probe = rockProbe(world);
const scatter = createRockScatter(seed, 1, [{ heightM: 1, acrossM: 2 }], probe, cfg);

/* every cell that could hold a rock within the ring of the square */
const pad = ring.ringMaxM + cfg.cellM;
const STRIDE = 13;
const out = new Float32Array(cfg.maxPerCell * STRIDE);
const rocks = [];
for (let ix = Math.floor((cx - half - pad) / cfg.cellM); ix <= Math.floor((cx + half + pad) / cfg.cellM); ix++) {
  for (let iz = Math.floor((cz - half - pad) / cfg.cellM); iz <= Math.floor((cz + half + pad) / cfg.cellM); iz++) {
    const n = scatter.generateCell(ix, iz, out, 0);
    for (let k = 0; k < n; k++) {
      const o = k * STRIDE;
      rocks.push({ x: out[o], z: out[o + 1], scale: out[o + 9] });
    }
  }
}
const inPlot = rocks.filter((r) => Math.abs(r.x - cx) <= half && Math.abs(r.z - cz) <= half);
console.log(
  `plot ${plotName} wears ${compName}, centre ${cx},${cz}, ${half * 2} m square, seed ${seed}, ` +
    `ring ${ring.ringMinM}-${ring.ringMaxM} m, flowerGain ${gain}`
);
console.log(
  `rocks: ${rocks.length} within ${pad.toFixed(0)} m, ${inPlot.length} inside the square ` +
    `(scale at x,z: ${inPlot.map((r) => `${r.scale.toFixed(2)} @ ${r.x.toFixed(1)},${r.z.toFixed(1)}`).join('  ') || 'none'})`
);

const distM = (x, z) =>
  rocks.length
    ? Math.min(...rocks.map((r) => Math.hypot(r.x - x, r.z - z)))
    : Number.POSITIVE_INFINITY;
const shape = { distance: { distanceM: distM }, ringMinM: ring.ringMinM, ringMaxM: ring.ringMaxM };

const n = Math.round((2 * half) / cellM);
let dOut = 0;
let nOut = 0;
let dRing = 0;
let nRing = 0;
let wSum = 0;
let nCore = 0;
for (let i = 0; i < n; i++) {
  for (let j = 0; j < n; j++) {
    const x = cx - half + (i + 0.5) * cellM;
    const z = cz - half + (j + 0.5) * cellM;
    const q = queryAt(world.field, probe.fields, x, z);
    const dens = forbDensityAt(q, splatWeights(q), FORBS_V1);
    const w = world.skirtInfluence(shape, x, z);
    if (w <= 0) {
      dOut += dens;
      nOut++;
    } else {
      dRing += dens;
      nRing++;
      wSum += dens * w;
      if (distM(x, z) < ring.ringMinM) nCore++;
    }
  }
}
const mOut = nOut ? dOut / nOut : 0;
const mRing = nRing ? dRing / nRing : 0;
/* the density-weighted mean weight: what the gain is actually multiplied by once
 * the feather is counted, over the ground the flowers stand on */
const wBar = dRing > 0 ? wSum / dRing : 0;
const mSkirt = mRing * (1 + (gain - 1) * wBar);
const need = wBar > 0 ? ((2 * mRing) / mOut - 1) / wBar + 1 : Number.NaN;
console.log(
  `cells: ${n * n} at ${cellM} m, ${nRing} inside the ring (${nCore} of them within ` +
    `${ring.ringMinM} m of a stone), ${nOut} open ground`
);
console.log(
  `forb density: open ${mOut.toFixed(4)}  ring before H4 ${mRing.toFixed(4)} ` +
    `(${mOut > 0 ? (mRing / mOut).toFixed(2) : '-'}x)  ` +
    `ring with skirt ${mSkirt.toFixed(4)} (${mOut > 0 ? (mSkirt / mOut).toFixed(2) : '-'}x)`
);
console.log(
  `gate >= 2x: ${mOut > 0 && mSkirt / mOut >= 2 ? 'PASS' : 'FAIL'}; ` +
    `mean ring weight ${wBar.toFixed(3)}; ` +
    `gain that lands the ring mean on 2x: ${Number.isFinite(need) ? need.toFixed(2) : 'n/a'}`
);
