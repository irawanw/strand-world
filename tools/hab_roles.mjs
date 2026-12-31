/* hab_roles.mjs - H5's gate: does each role grow where the table says?
 * (docs/G13_HABITAT.md 4 H5, 5)
 *
 * Purpose: the role table is worth exactly what its measurement is worth, and the
 * gate is a number - "each role's co-location number (trail edge, rock ring, bank,
 * hollow) >= 2x open ground". So walk the plot at `--cell` metres and ask the
 * WORLD what each species' density is at every point: the same product
 * `forbCells.bakeCell` pays for one cell - `forbDensityAt` over the splat weights,
 * times the trail's edge gain, times the rock's ring - multiplied by that
 * species' own share of the cell. Then split the points by the rule's OWN reach:
 * inside it, and open ground outside it. The ratio is the gate.
 *
 * Two columns on purpose. The species number is what the player sees; the layer's
 * BAND score inside and outside is what the composition would do on its own, so a
 * role that passes on its bands while its co-location does nothing is visible as
 * the different fix it is. `bank` and `hollow` print as "no index": the record
 * answers NO_COLOCATION there, so a rule naming them is exactly 1 and the ratio
 * cannot move - saying so beats reporting a pass nobody measured.
 *
 * `--lab 0` leaves the lab closed, which is the shipped world: no composition, no
 * trail, no ring, the fixed species shares. Same points, same functions, so the
 * two runs differ by the composition and nothing else.
 *
 * Node only: src/world is pure data and the loaders are tools/habWorld.mjs. It is
 * a scout - keep it under a minute.
 *
 * Usage:
 *   node tools/hab_roles.mjs [--plot rockBench] [--lab 1] [--cell 0.5] [--seed 7]
 */
import { loadHabWorld, loadHabitatRules, rockProbe } from './habWorld.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const plotName = arg('plot', 'rockBench');
const seed = Number(arg('seed', 7));
const cellM = Number(arg('cell', 0.5));
const armed = arg('lab', '1') !== '0';

const world = await loadHabWorld(seed);
const rules = await loadHabitatRules();
const lab = rules.habitatLab;
lab.armHabitatLab(armed, armed ? plotName : undefined);

const plot = world.LAB_PLOTS[plotName];
if (!plot) throw new Error(`no lab plot named ${plotName}`);
const compName = plot.compositionName ?? plotName;
const comp = armed ? lab.habitatLabComposition() : null;
const [cx, cz] = arg('centre', `${plot.centreX},${plot.centreZ}`).split(',').map(Number);
const half = Number(arg('half', plot.sizeM / 2));

/* the rock field the renderer builds, at the reach the widest rock rule asks for */
const rockCfg = world.SCATTER_V1.rock;
const scatter = world.createRockScatter(
  seed,
  1,
  [{ heightM: 1, acrossM: 2 }],
  rockProbe(world),
  rockCfg
);
const rockRules = (comp?.layers ?? []).flatMap((l) => l.colocate ?? []).filter((r) => r.near === 'rock');
const rockReach = Math.max(comp?.rockSkirt.ringMaxM ?? 1.5, ...rockRules.map((r) => r.withinM));
const rock = rules.createRockIndex(scatter, {
  cellM: rockCfg.cellM,
  maxPerCell: rockCfg.maxPerCell,
  reachM: rockReach
});
if (armed) lab.setHabitatRockField(rock);
const trail = armed ? lab.habitatLabTrail() : null;
const frame = { sunFacingRad: comp?.sunFacingRad ?? 0 };

const fields = new world.MaterialFields(seed, world.field);
/* the map the BAKE draws: unarmed this is the shipped table, armed it is the
 * composition's layers (config/habitat/flowerBridge.ts), which is the whole point
 * of measuring with the lab open. */
const fc = lab.habitatLabFlower(rules.FLOWER_COMPOSITION_V1);
const share = world.FORBS_V1.species.share;
const species = [
  { slot: 'dandelion', base: fc.enabled ? null : share.dandelion },
  { slot: 'daisy', base: fc.enabled ? null : share.daisy },
  { slot: 'yarrow', base: fc.enabled ? null : share.yarrow }
];

/** One sampled point: the density the bake would draw, split by species. */
function sample(x, z) {
  const q = world.queryAt(world.field, fields, x, z);
  const s = 1;
  const gx = (world.field.heightAt(x + s, z) - world.field.heightAt(x - s, z)) / (2 * s);
  const gz = (world.field.heightAt(x, z + s) - world.field.heightAt(x, z - s)) / (2 * s);
  const rec = rules.fieldRecordAt(world.field, fields, { trail, rock }, x, z, q);
  const dens =
    world.forbDensityAt(q, world.splatWeights(q, lab.habitatSplatConfigAt(x, z)), world.FORBS_V1) *
    lab.habitatTrailForbMul(x, z) *
    lab.habitatSkirtForbMul(x, z);
  const cell = { h: q.heightM, slopeDeg: q.slopeDeg, moisture: q.moisture, curvature: q.curvature, gx, gz };
  const near = { trailDistM: rec.trailDistM, rockDistM: rec.rockDistM };
  const w = fc.enabled
    ? rules.flowerWeightsAt(seed, x, z, cell, fc, near)
    : [species[0].base, species[1].base, species[2].base, 0];
  return { rec, dens, per: species.map((_, i) => dens * (w[i] ?? 0)) };
}

const n = Math.round((2 * half) / cellM);
const pts = [];
for (let i = 0; i < n; i++) {
  for (let j = 0; j < n; j++) {
    const x = cx - half + (i + 0.5) * cellM;
    const z = cz - half + (j + 0.5) * cellM;
    pts.push({ x, z, ...sample(x, z) });
  }
}

console.log(
  `plot ${plotName} ${armed ? `wears ${compName}` : 'UNARMED (shipped world)'}, ` +
    `${n}x${n} points at ${cellM} m over ${n * cellM} m, seed ${seed}, ` +
    `species ${fc.enabled ? 'from the composition weights' : 'from the fixed shares'}`
);

const mean = (list, pick) => (list.length ? list.reduce((a, p) => a + pick(p), 0) / list.length : 0);
const fmt = (v) => (Number.isFinite(v) ? v.toFixed(4) : '-');

/* what the plot actually offers, before any rule is blamed for a role that
 * cannot live there: the four numbers the bands threshold on. A role whose bands
 * never fire is a band that does not describe THIS ground, not a bug. */
const quant = (vals, f) => {
  const v = [...vals].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.round(f * (v.length - 1)))] ?? 0;
};
console.log('\nthe ground this square offers (min / p25 / median / p75 / max):');
for (const name of ['moisture', 'curvature', 'slopeDeg']) {
  const vals = pts.map((p) => p.rec[name]);
  console.log(
    `  ${name.padEnd(10)} ${[0, 0.25, 0.5, 0.75, 1].map((f) => quant(vals, f).toFixed(2)).join(' / ')}`
  );
}
const sun = pts.map((p) => rules.sunTerm(p.rec, frame.sunFacingRad));
console.log(`  sun        ${[0, 0.25, 0.5, 0.75, 1].map((f) => quant(sun, f).toFixed(2)).join(' / ')}`);

for (const [si, sp] of species.entries()) {
  const layer = comp?.layers.find((l) => l.slot === sp.slot);
  console.log(`\n${sp.slot}${layer ? '' : ' (no layer in this composition)'}`);
  const rulesHere = layer?.colocate ?? [{ near: 'none', withinM: 0, gain: 1 }];
  for (const r of rulesHere) {
    if (r.near === 'none') {
      const all = mean(pts, (p) => p.per[si]);
      console.log(`  no co-location rule; whole plot mean density ${fmt(all)}`);
      continue;
    }
    const dist = (p) => p.rec[`${r.near}DistM`];
    if (!pts.some((p) => Number.isFinite(dist(p)))) {
      console.log(`  ${r.near} within ${r.withinM} m: NO INDEX - the record answers Infinity, gain is 1, ratio cannot move`);
      continue;
    }
    /* A rule with `fromM` is a BAND: its role ground is the lip, not the disc.
     * The thing itself (bare dirt, a stone) belongs to the OPEN side - it is
     * ground the role does not want, and counting it as role ground is how a
     * correct rule reads 0.78x and gets "fixed" by making it wrong. */
    const from = r.fromM ?? 0;
    const inside = pts.filter((p) => dist(p) >= from && dist(p) < r.withinM);
    const open = pts.filter((p) => dist(p) < from || dist(p) >= r.withinM);
    const onIt = pts.filter((p) => dist(p) < from).length;
    const din = mean(inside, (p) => p.per[si]);
    const dout = mean(open, (p) => p.per[si]);
    const ratio = dout > 0 ? din / dout : Number.POSITIVE_INFINITY;
    const sin = mean(inside, (p) => rules.habitatScore(p.rec, layer, frame));
    const sout = mean(open, (p) => rules.habitatScore(p.rec, layer, frame));
    const shape = from > 0 ? `${from}-${r.withinM} m band` : `within ${r.withinM} m`;
    console.log(
      `  ${r.near} ${shape} (gain ${r.gain}): ${inside.length} pts density ${fmt(din)} vs ` +
        `${open.length} open ${fmt(dout)} = ${ratio.toFixed(2)}x ${ratio >= 2 ? 'PASS' : 'FAIL'}; ` +
        `band score ${sin.toFixed(3)} vs ${sout.toFixed(3)}; ` +
        `all-forb density ${fmt(mean(inside, (p) => p.dens))} vs ${fmt(mean(open, (p) => p.dens))}` +
        (from > 0 ? `; ${onIt} pts on the thing itself, counted as open` : '')
    );
  }
  /* The other half of the role table, and the only half a FORB can win on its
   * own: the forb weight multiplies a co-location PRESENCE (0..1, `siteAt` in
   * world/scatter/flowerField.ts), never the rule's gain, so a gain of 4 moves
   * no plant anywhere - only the bands make one ground carry more of a species
   * than another. So a role the bands describe (dandelion: sunny convex banks)
   * gets the same gate as a scatter layer's plantRate line below, index or no
   * index, and the co-location line above stays as the reach-shaped half. */
  if (!layer) continue;
  const bandAt = (p) => rules.habitatAt(p.rec, layer.bands, frame);
  const good = pts.filter((p) => bandAt(p) >= 0.5);
  const rest = pts.filter((p) => bandAt(p) < 0.5);
  const bdin = mean(good, (p) => p.per[si]);
  const bdout = mean(rest, (p) => p.per[si]);
  const bratio = bdout > 0 ? bdin / bdout : Number.POSITIVE_INFINITY;
  console.log(
    `  bands (score >= 0.5): role ground ${good.length} pts density ${fmt(bdin)} vs ` +
      `${rest.length} open ${fmt(bdout)} = ${bratio.toFixed(2)}x ${bratio >= 2 ? 'PASS' : 'FAIL'}`
  );
}

for (const layer of comp?.layers ?? []) {
  if (species.some((s) => s.slot === layer.slot)) continue;
  const sc = pts.map((p) => rules.habitatScore(p.rec, layer, frame));
  const m = sc.reduce((a, v) => a + v, 0) / (sc.length || 1);
  const hot = sc.filter((v) => v > 0.5).length;
  console.log(
    `\n${layer.slot}: band score mean ${fmt(m)}, ${hot}/${sc.length} points above 0.5 ` +
      `(the share of the plot this role could live in)`
  );
  if (layer.plantRate === undefined) continue;
  /* An instanced kind placed from this layer: the density the scatter will use is
   * score x plantRate, so the gate is that number on the layer's own ground
   * against the rest of the plot (docs/G13_HABITAT.md 5: >= 2x). */
  const dens = (p) => rules.habitatScore(p.rec, layer, frame) * layer.plantRate;
  const good = pts.filter((_, i) => sc[i] >= 0.5);
  const rest = pts.filter((_, i) => sc[i] < 0.5);
  if (good.length === 0) {
    console.log('  plantRate ' + layer.plantRate + ': no ground in this square - nothing to measure (tools/hab_bushspot.mjs finds the squares that have it)');
    continue;
  }
  const din = mean(good, dens);
  const dout = mean(rest, dens);
  const ratio = dout > 0 ? din / dout : Number.POSITIVE_INFINITY;
  console.log(
    `  plantRate ${layer.plantRate}: role ground ${good.length} pts density ${fmt(din)} vs ` +
      `${rest.length} other ${fmt(dout)} = ${ratio.toFixed(2)}x ${ratio >= 2 ? 'PASS' : 'FAIL'}`
  );
}
