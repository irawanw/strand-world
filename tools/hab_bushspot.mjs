/* hab_bushspot.mjs - where on the island does a BUSH DRIFT have ground to grow on?
 * (docs/G13_HABITAT.md 5 H5c: "bush drifts on the dry convex ground")
 *
 * Purpose: the gate tool says the `fieldBush` layer scores 0.0000 mean over both
 * lab plots and not one point in 400 clears 0.5 - the role has NO ground inside
 * either 10 m square, so tuning its bands there would be tuning against nothing.
 * This walks the island on a coarse grid, scores every point with the SAME
 * `habitatScore` the composition uses, and prints the best squares: the ground a
 * drift needs is a run of points above the band, not one lucky pixel, so the
 * ranking is the mean over a plot-sized square.
 *
 * Node only (src/world is pure data), like hab_rockspot.mjs.
 *
 * Usage:
 *   node tools/hab_bushspot.mjs [--plot meadowSlope] [--slot fieldBush]
 *                               [--centre x,z] [--radius 600] [--step 10]
 *                               [--top 8] [--seed 7]
 * Prints the distribution of the four bands the layer thresholds on (so a band
 * that cannot fire on this island is visible as a band problem, not a plot
 * problem), then two rankings: the squares that are most of this ground, and the
 * squares where the ground RUNS OUT (25-75 % of the square) - a drift, which is
 * the only shape the >= 2x gate can be measured inside.
 *
 * How to change safely: a scout, not a game path. Its score is a ranking, not a
 * tuning number, so it is not in docs/TUNING.md. */
import { loadHabWorld, loadHabitatRules, rockProbe } from './habWorld.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const seed = Number(arg('seed', 7));
const plotName = arg('plot', 'meadowSlope');
const slot = arg('slot', 'fieldBush');
const radius = Number(arg('radius', 600));
const step = Number(arg('step', 10));
const topN = Number(arg('top', 8));

const world = await loadHabWorld(seed);
const rules = await loadHabitatRules();
const plot = world.LAB_PLOTS[plotName];
const comp = world.HABITAT_COMPOSITIONS[plot.compositionName ?? plotName];
const layer = comp.layers.find((l) => l.slot === slot);
if (!layer) throw new Error(`composition ${plot.compositionName ?? plotName} has no ${slot} layer`);
const frame = { sunFacingRad: comp.sunFacingRad };
const probe = rockProbe(world);
const NO_INDEX = { trail: null, rock: null };
const [cx, cz] = (arg('centre', `${plot.centreX},${plot.centreZ}`) ?? '').split(',').map(Number);

/** The layer's score at one point, plus the numbers its bands threshold on. */
function at(x, z) {
  const q = world.queryAt(world.field, probe.fields, x, z);
  const rec = rules.fieldRecordAt(world.field, probe.fields, NO_INDEX, x, z, q);
  return { s: rules.habitatScore(rec, layer, frame), rec };
}

/* The square to rank. Default = the plot the lab opens, but a SHRUB drift needs
 * more role ground than a 10 m frame holds (a shrub cell is 8 m), so `--size 20`
 * is the honest question for that role. */
const HALF = Number(arg('size', plot.sizeM)) / 2;
const SAMPLES = []; // coarse pass, for the distribution
const hits = []; // coarse points that at least half-live there
for (let x = cx - radius; x <= cx + radius; x += step) {
  for (let z = cz - radius; z <= cz + radius; z += step) {
    const p = at(x, z);
    SAMPLES.push(p.rec);
    if (p.s > 0.5) hits.push([p.s, x, z]);
  }
}
console.log(
  `${slot} in ${plot.compositionName ?? plotName}: ${hits.length}/${SAMPLES.length} points above 0.5 ` +
    `over ${((2 * radius) / 1000).toFixed(1)} km at ${step} m, centre ${cx},${cz}`
);

const quant = (vals, f) => {
  const v = [...vals].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.round(f * (v.length - 1)))] ?? 0;
};
const edge = (b) => (b ? `[${b.join(', ')}]` : 'none');
console.log('\nthe island offers (min / p25 / median / p75 / max) and the layer wants:');
for (const name of ['moisture', 'curvature', 'slopeDeg', 'sun']) {
  const vals =
    name === 'sun'
      ? SAMPLES.map((r) => rules.sunTerm(r, frame.sunFacingRad))
      : SAMPLES.map((r) => r[name]);
  const want = layer.bands[name === 'sun' ? 'sun' : name];
  console.log(
    `  ${name.padEnd(10)} ${[0, 0.25, 0.5, 0.75, 1].map((f) => quant(vals, f).toFixed(2)).join(' / ')}   wants ${edge(want)}`
  );
}

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
/* A drift is a RUN of ground, so rank the squares by their mean, not by their
 * best point: one 0.9 in a sea of 0.1 is a shrub that cannot cluster. */
const seen = new Set();
const squares = hits
  .sort((a, b) => b[0] - a[0])
  .filter(([_, x, z]) => {
    const key = `${Math.round(x / HALF)}:${Math.round(z / HALF)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })
  .slice(0, 40)
  .map(([_, x, z]) => {
    const sc = [];
    let slope = 0;
    let dry = 0;
    for (let dx = -HALF; dx <= HALF; dx += 2) {
      for (let dz = -HALF; dz <= HALF; dz += 2) {
        const p = at(x + dx, z + dz);
        sc.push(p.s);
        slope += p.rec.slopeDeg;
        dry += p.rec.moisture;
      }
    }
    const hi = sc.filter((v) => v >= 0.5);
    const lo = sc.filter((v) => v < 0.5);
    return {
      x,
      z,
      mean: sc.reduce((a, v) => a + v, 0) / sc.length,
      share: hi.length / sc.length,
      contrast: hi.length && lo.length ? mean(hi) / mean(lo) : 0,
      slope: slope / sc.length,
      moisture: dry / sc.length
    };
  });

const byMean = [...squares].sort((a, b) => b.mean - a.mean).slice(0, topN);
console.log(`\nbest ${HALF * 2} m squares (mean score is what a drift needs):`);
for (const s of byMean) {
  console.log(
    `  ${s.x.toFixed(0)},${s.z.toFixed(0)}  mean ${s.mean.toFixed(3)}  share ${s.share.toFixed(2)}  slope ${s.slope.toFixed(1)} deg  moisture ${s.moisture.toFixed(2)}`
  );
}

/* A DRIFT, not a field: the picture the refs show is role ground that runs out, so
 * the useful square has some of it and some of the other thing - and the gate
 * (>= 2x the open ground) is only measurable inside one frame then. */
const mixed = squares
  .filter((s) => s.share >= 0.25 && s.share <= 0.75 && s.contrast >= 2)
  .sort((a, b) => b.contrast - a.contrast)
  .slice(0, topN);
console.log(`\nbest CONTRAST squares (25-75 % role ground, role/open >= 2x - a drift that ends):`);
for (const s of mixed) {
  console.log(
    `  ${s.x.toFixed(0)},${s.z.toFixed(0)}  mean ${s.mean.toFixed(3)}  share ${s.share.toFixed(2)}  contrast ${s.contrast.toFixed(2)}x  slope ${s.slope.toFixed(1)} deg  moisture ${s.moisture.toFixed(2)}`
  );
}
if (!mixed.length) console.log('  none in this scan - widen --radius or loosen the layer bands');
