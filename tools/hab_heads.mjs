/* hab_heads.mjs - does a flower HEAD sit IN the sward it grows out of?
 *
 * Purpose: R1 (planner 23:57). The composition states a TARGET - the head top
 * sits `headAboveM[0]..headAboveM[1]` metres above the blade top of the cell it
 * grows in, and `hiddenFrac` of the heads sit at the floor of that band - and
 * config/habitat/forbHeads.ts solves the stem that achieves it. This tool walks
 * the same bake on the same plot and prints, per species, the PERCENTILES OF
 * (head top - local blade top) in centimetres and the hidden share, then GATES
 * them against the composition's own numbers: the band must hold p10..p90 and
 * the hidden share must be within 5 points of hiddenFrac. Exit code 1 on FAIL,
 * so a review round cannot be closed on a meadow where the flowers are still
 * floating - or, as R1 first did, buried.
 *
 * Usage: node tools/hab_heads.mjs [--centre -1821,-4037] [--square 80] [--seed 7]
 *                                  [--densest 5]
 * Prints one line per species (n, blade top, band percentiles, hidden %, gate)
 * plus the densest cells in the square, which is where a judge cam goes.
 *
 * Invariants: the solve is IMPORTED from src (config/habitat/forbHeads.ts), not
 * re-typed here, and the plants come from tools/lib/forbBake.mjs - the ONE CPU
 * copy of the render bake - so what is measured is what the bake writes. Like the
 * bake, the sward top is taken at the CELL CENTRE's moisture (that is the "local
 * blade top at that cell" the target is defined against) and from the NEAR tier,
 * which is the grass the 1-6 m judge cam draws.
 * Node only, no GPU, no browser. Nothing is written. */
import { loadField } from './demField.mjs';
import { bakeForbCell } from './lib/forbBake.mjs';
import { loadWorldModules } from './lib/ssrWorld.mjs';
import { plotArgs } from './lib/plotArgs.mjs';

/* the seed, the centre and the square come from the shared plot flags */
const { arg, seed, cx, cz, square } = plotArgs();
const NAMES = ['dandelion', 'daisy', 'yarrow'];
/* the hidden share may miss the target by this much and still pass */
const HIDDEN_SLACK = 0.05;

const { field } = await loadField(seed);
const W = await loadWorldModules();
const { queryAt, splatWeights, MaterialFields, ff, FLOWER_COMPOSITION_V1, forbDensityAt, forbPlants, FORBS_V1 } = W;
const comp = await W.srv.ssrLoadModule('/src/config/habitat/compositions/meadowSlope.ts');
const gate = await W.srv.ssrLoadModule('/src/config/habitat/labLayerScore.ts');
const lab = await W.srv.ssrLoadModule('/src/config/habitatLab.ts');
const grassCfg = await W.srv.ssrLoadModule('/src/config/grass.ts');
const bridge = await W.srv.ssrLoadModule('/src/config/habitat/grassBridge.ts');
const heads = await W.srv.ssrLoadModule('/src/config/habitat/forbHeads.ts');
W.srv.close();
/* the gate only answers for the plot the frame is shot in */
lab.armHabitatLab(true, 'meadowSlope');

/* the same numbers the bake reads: the composition's targets, the sward its
 * grass block produces, and the stature ratio over the forb table */
const TARGETS = NAMES.map((slot) => gate.habitatForbHeads(slot));
const tuned = bridge.grassTuningWith(
  grassCfg.GRASS_V1,
  comp.MEADOW_SLOPE_V1.grass,
  comp.MEADOW_SLOPE_V1.grassOverride
);
const meanStem = (slot) => {
  const r = FORBS_V1.species[slot].stemHeightM;
  return (r[0] + r[1]) * 0.5;
};
const tallest = Math.max(...NAMES.map(meanStem));
const cfg = { ...FLOWER_COMPOSITION_V1, enabled: true };
const fields = new MaterialFields(seed, field);

const fc = FORBS_V1.window.cellM;
const c0x = Math.floor((cx - square / 2) / fc);
const c0z = Math.floor((cz - square / 2) / fc);
const nc = Math.round(square / fc);
const rows = NAMES.map(() => []);
const dense = [];
for (let i = 0; i < nc; i++) {
  for (let j = 0; j < nc; j++) {
    const cell = bakeForbCell(
      { queryAt, splatWeights, flowerWeightsAt: ff.flowerWeightsAt, forbDensityAt, forbPlants },
      seed,
      field,
      fields,
      FORBS_V1,
      c0x + j,
      c0z + i,
      fc,
      0,
      cfg
    );
    const plants = cell.plants;
    if (plants.length > 0)
      dense.push({ n: plants.length, x: cell.x0, z: cell.z0, h: cell.h0, sp: plants[0].species });
    if (dense.length > 4000) dense.sort((a, b) => b.n - a.n);
    /* the bake's one query per cell is what the target is solved against */
    const qc = queryAt(field, fields, cell.x0, cell.z0);
    const bladeTop = heads.swardTopM(tuned.near, tuned.moistHeight, tuned.tuftHeights, qc.moisture);
    for (const p of plants) {
      const t = TARGETS[p.species];
      const stem = t
        ? heads.stemForHead(t, bladeTop, meanStem(NAMES[p.species]) / tallest, p.headD, (p.jit + 1) * 0.5)
        : p.stemH;
      rows[p.species].push({
        above: stem + p.headD * 0.5 - bladeTop,
        raw: p.stemH + p.headD * 0.5 - bladeTop,
        blade: bladeTop
      });
    }
  }
}

dense.sort((a, b) => b.n - a.n);
console.log(
  'densest cells (world x, z, ground y, plants, species): ' +
    dense
      .slice(0, Number(arg('densest', 5)))
      .map((d) => `(${d.x.toFixed(1)}, ${d.z.toFixed(1)}, ${d.h.toFixed(2)}, n=${d.n}, sp=${NAMES[d.sp]})`)
      .join(' ')
);
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
const cm = (m) => (100 * m).toFixed(1);
console.log(
  `plot meadowSlope ${square} m: moistHeight ${tuned.moistHeight[0]}..${tuned.moistHeight[1]} ` +
    `near ${tuned.near.heightMinM}..${tuned.near.heightMaxM} (ceil ${tuned.near.heightCeilM}) ` +
    `tuftHeights ${tuned.tuftHeights.join('/')} tallest forb stem ${tallest.toFixed(2)} m`
);
let pass = true;
for (let s = 0; s < NAMES.length; s++) {
  const r = rows[s];
  if (r.length === 0) {
    console.log(`${NAMES[s].padEnd(10)} 0 plants in the square`);
    continue;
  }
  const t = TARGETS[s];
  const mean = (k) => r.reduce((a, b) => a + b[k], 0) / r.length;
  const above = r.map((o) => o.above).sort((a, b) => a - b);
  const hidden = r.filter((o) => o.above <= 0).length / r.length;
  const inBand = r.filter((o) => o.above >= t.aboveLoM - 0.001 && o.above <= t.aboveHiM + 0.001).length / r.length;
  const okBand = pct(above, 0.1) >= t.aboveLoM - 0.001 && pct(above, 0.9) <= t.aboveHiM + 0.001;
  const okHidden = Math.abs(hidden - t.hiddenFrac) <= HIDDEN_SLACK;
  const okShare = inBand >= 1 - HIDDEN_SLACK;
  if (!okBand || !okHidden || !okShare) pass = false;
  console.log(
    `${NAMES[s].padEnd(10)} n=${String(r.length).padStart(4)} target ${cm(t.aboveLoM)}..${cm(t.aboveHiM)} cm above the blade top, hidden ${(100 * t.hiddenFrac).toFixed(0)}%  ` +
      `blade top ${mean('blade').toFixed(3)} m  head-top MINUS blade top: raw ${cm(pct(r.map((o) => o.raw).sort((a, b) => a - b), 0.5))} cm -> ` +
      `p10 ${cm(pct(above, 0.1))} p50 ${cm(pct(above, 0.5))} p90 ${cm(pct(above, 0.9))} cm  ` +
      `hidden ${(100 * hidden).toFixed(0)}% in-band ${(100 * inBand).toFixed(0)}%  ` +
      `${okBand && okHidden && okShare ? 'PASS' : 'FAIL'}${okBand ? '' : ' [band]'}${okHidden ? '' : ' [hidden]'}${okShare ? '' : ' [share]'}`
  );
}
console.log(pass ? `GATE ${NAMES.length}/${NAMES.length} species PASS` : 'GATE FAIL');
process.exit(pass ? 0 : 1);
