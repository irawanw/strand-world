/* trail_path.mjs - lay a worn path across a habitat-lab plot ALONG THE CONTOUR
 * and measure what it paints, before a single pixel is rendered
 * (docs/G13_HABITAT.md 4 H2: "the trail is a polyline input").
 * Purpose: a path that cuts a fall line reads as a ditch, and one drawn by hand
 * does not follow the ground. This walks the REAL height field (the same
 * world/height/createField.ts the main thread and the chunk worker use, through
 * tools/demField.mjs) perpendicular to the gradient, holding one height level,
 * then measures the strip it makes inside the plot with the SAME
 * world/habitat/trail.ts the bake will use.
 * Inputs: --centre x,z (default: the meadowSlope lab plot), --square M (the
 * plot), --step M (the walk), --sample M (the measurement grid), --out-every N
 * (decimate).
 * Outputs: stdout - the polyline as a TS-ready flat array to paste into
 * src/config/habitat/compositions/meadowSlope.ts `trail.path`, the contour
 * quality (how many metres the walk slipped off its level), and the plot
 * coverage: worn-core share, margin share, and the mean grass multiplier on and
 * off the path.
 * Invariants: reads only - it writes no file. Every number it prints comes from
 * config/habitat/compositions/meadowSlope.ts's `trail` rules, so the composition
 * is still the single source of truth; run it on the 3060 with
 * `bash tools/rf.sh trail` (this box runs no heavy Node).
 * How to change safely: if the walk cannot hold its level (slip > ~1 m over the
 * plot), the ground is too steep for a straight traverse and the path needs a
 * switchback - that is a real finding, not a knob to hide. */
import { createServer } from 'vite';
import { loadField } from './demField.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : dflt;
};
const num = (name, dflt) => Number(arg(name, dflt));

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const trail = await s.ssrLoadModule('/src/world/habitat/trail.ts');
const lab = await s.ssrLoadModule('/src/config/habitat/labPlots.ts');
const comp = await s.ssrLoadModule('/src/config/habitat/compositions/meadowSlope.ts');
const MT = await s.ssrLoadModule('/src/config/materials.ts');
const AST = await s.ssrLoadModule('/src/config/habitat/assets.ts');
const SPL = await s.ssrLoadModule('/src/world/materials/splat.ts');
const SPLC = await s.ssrLoadModule('/src/config/splat.ts');
const FLD = await s.ssrLoadModule('/src/world/materials/fields.ts');
await s.close();

const plotName = arg('plot', lab.LAB_PLOT_DEFAULT);
const plot = lab.LAB_PLOTS[plotName];
if (!plot) throw new Error(`no lab plot named ${plotName}`);
const rules = comp.MEADOW_SLOPE_V1.trail;
const cxDefault = plot.centreX;
const czDefault = plot.centreZ;
const cx = num('centre-x', cxDefault);
const cz = num('centre-z', czDefault);
const size = num('square', plot.sizeM ?? 10);
const stepM = num('step', 0.5);
const sampleM = num('sample', 0.25);
const outEvery = num('out-every', 2);

const { field } = await loadField(7);
// The material fields, so the tool asks the SAME rule engine the ground shader
// asks (splatPrimary is the CPU twin of splatTop) rather than a colour guess.
const fields = new FLD.MaterialFields(7, field);
const h = (x, z) => field.heightAt(x, z);
const eps = 0.5;
const grad = (x, z) => [(h(x + eps, z) - h(x - eps, z)) / (2 * eps), (h(x, z + eps) - h(x, z - eps)) / (2 * eps)];

// ---- lay the path: the contour line through the plot centre, walked OUT to
// both edges (plus a margin, so the strip never ends inside the frame) and back.
const half = plot.halfSizeM + num('extend', 2);

let slipMax = 0;
let steps = 0;

/** March from (sx,sz) along the contour for `sign` * stepM at a time, holding
 * the level, until the point leaves the extended plot box. */
function march(sx, sz, sign) {
  let x = sx;
  let z = sz;
  const pts = [[x, z]];
  for (let i = 0; i < 4000; i++) {
    const [gx, gz] = grad(x, z);
    const glen = Math.hypot(gx, gz) || 1;
    x += ((gz / glen) * sign) * stepM;
    z += ((-gx / glen) * sign) * stepM;
    for (let k = 0; k < 4; k++) {
      const err = h(x, z) - level;
      const [hx, hz] = grad(x, z);
      const h2 = hx * hx + hz * hz;
      if (h2 < 1e-8) break;
      const s2 = Math.max(-0.5, Math.min(0.5, -err / h2));
      x += hx * s2;
      z += hz * s2;
    }
    slipMax = Math.max(slipMax, Math.abs(h(x, z) - level));
    steps++;
    pts.push([x, z]);
    if (Math.abs(x - cx) > half || Math.abs(z - cz) > half) break;
  }
  return pts;
}

// the level set through the plot centre: pull the centre onto it first
let level = h(cx, cz);
let start = [cx, cz];
for (let k = 0; k < 8; k++) {
  const [bx, bz] = start;
  const err = h(bx, bz) - level;
  const [gx, gz] = grad(bx, bz);
  const g2 = gx * gx + gz * gz;
  if (g2 < 1e-8) break;
  const s2 = Math.max(-0.5, Math.min(0.5, -err / g2));
  start = [bx + gx * s2, bz + gz * s2];
}
level = h(start[0], start[1]);
const back = march(start[0], start[1], -1).reverse();
const fwd = march(start[0], start[1], 1);
const raw = back.concat(fwd.slice(1));

const kept = raw.filter((_, i) => i % outEvery === 0 || i === raw.length - 1);
const path = kept.flat().map((v) => Math.round(v * 100) / 100);
let lengthM = 0;
for (let i = 0; i + 3 < path.length; i += 2)
  lengthM += Math.hypot(path[i + 2] - path[i], path[i + 3] - path[i + 1]);

// ---- measure what it paints, over the plot, with the shipped trail maths
const shape = {
  points: path,
  widthMinM: rules.widthMinM,
  widthMaxM: rules.widthMaxM,
  wobbleM: rules.wobbleM,
  edgeM: rules.edgeWidthM,
  seed: 7
};
const reach = trail.trailReachM(shape);
const box = trail.trailBBox(shape, reach);
let n = 0;
let coreCells = 0;
let edgeCells = 0;
// The H2 gate: the share of the plot the ground paints as the path's dirt, and
// as its pebbles - measured with the same boost the shader adds.
const rowOf = (slot) =>
  MT.MATERIALS_V1.findIndex((m) => m.id === AST.HABITAT_ASSETS_V1[slot].model);
const dirtRow = rowOf(rules.dirtSlot);
const pebbleRow = rowOf(rules.pebbleSlot);
const dirtGain = dirtRow >= 0 ? MT.MATERIALS_V1[dirtRow].rule.trailGain ?? 0 : 0;
const pebbleGain = pebbleRow >= 0 ? MT.MATERIALS_V1[pebbleRow].rule.trailGain ?? 0 : 0;
const dirtId = MT.MATERIALS_V1[dirtRow]?.id;
const pebbleId = MT.MATERIALS_V1[pebbleRow]?.id;
const trailCfg = { ...SPLC.SPLAT_V1, scoreAdd: {} };
let dirtCells = 0;
let pebbleCells = 0;
let dirtCellsOff = 0;
/** every cell's rule query plus its path influence, for the gain sweep below */
const cells = [];
let grassMulOn = 0;
let grassMulOff = 0;
let onN = 0;
let offN = 0;
for (let sx = cx - size / 2; sx <= cx + size / 2; sx += sampleM) {
  for (let sz = cz - size / 2; sz <= cz + size / 2; sz += sampleM) {
    const inf = trail.trailInfluence(shape, sx, sz);
    n++;
    if (inf.core > 0.5) coreCells++;
    if (inf.edge > 0 && inf.core <= 0.5) edgeCells++;
    const q = SPL.queryAt(field, fields, sx, sz);
    if (SPL.splatPrimary(q, SPLC.SPLAT_V1, MT.MATERIALS_V1) === dirtRow) dirtCellsOff++;
    trailCfg.scoreAdd[dirtId] = dirtGain * inf.core;
    trailCfg.scoreAdd[pebbleId] = pebbleGain * inf.edge;
    const prim = SPL.splatPrimary(q, trailCfg, MT.MATERIALS_V1);
    if (prim === dirtRow) dirtCells++;
    else if (prim === pebbleRow) pebbleCells++;    cells.push({ core: inf.core, edge: inf.edge, q });
    const mul = trail.trailGrassMul(inf, rules.coreGrassZero, rules.edgeShortFrac);
    if (inf.edge > 0) {
      grassMulOn += mul;
      onN++;
    } else {
      grassMulOff += mul;
      offN++;
    }
  }
}

console.log(`plot centre (${cx}, ${cz}) size ${size} m; level ${level.toFixed(2)} m`);
console.log(`walked ${steps} steps of ${stepM} m; path length ${lengthM.toFixed(1)} m; slip off level ${slipMax.toFixed(2)} m`);
console.log(`reach ${reach.toFixed(2)} m; bbox [${box.map((v) => v.toFixed(1)).join(', ')}]`);
console.log(`plot cells ${n}: worn core ${coreCells} (${((coreCells / n) * 100).toFixed(1)} %), margin ${edgeCells} (${((edgeCells / n) * 100).toFixed(1)} %)`);
console.log(
  `dirt share ${((dirtCells / n) * 100).toFixed(1)} % (pebble ${((pebbleCells / n) * 100).toFixed(1)} %); without the path ${((dirtCellsOff / n) * 100).toFixed(1)} %`
);
// The winning strip's width is set by where `gain x core` crosses the gap between
// the sward's score and the dirt's, so the gain is the number that decides how
// wide the ground reads as worn - not the composition's width, which is the
// path's real width. One run, several candidates, so the config number is chosen
// from measured shares instead of a dozen remote runs.
const sweep = (name) => (arg(name, '') || '').split(',').filter(Boolean).map(Number);
const shareAt = (dirtG, pebbleG) => {
  let d = 0;
  let p = 0;
  for (const c of cells) {
    trailCfg.scoreAdd[dirtId] = dirtG * c.core;
    trailCfg.scoreAdd[pebbleId] = pebbleG * c.edge;
    const prim = SPL.splatPrimary(c.q, trailCfg, MT.MATERIALS_V1);
    if (prim === dirtRow) d++;
    else if (prim === pebbleRow) p++;
  }
  return `gain ${dirtG}/${pebbleG}: dirt ${((d / n) * 100).toFixed(1)} %, pebble ${((p / n) * 100).toFixed(1)} %`;
};
for (const g of sweep('dirt-sweep')) console.log('  dirt sweep ' + shareAt(g, pebbleGain));
for (const g of sweep('pebble-sweep')) console.log('  pebble sweep ' + shareAt(dirtGain, g));
console.log(`grass multiplier on the path ${(grassMulOn / Math.max(1, onN)).toFixed(3)}, off it ${(grassMulOff / Math.max(1, offN)).toFixed(3)}`);
// --probe 1 prints stands a camera can stand on: points a few metres either
// side of the path's mid vertex, along its perpendicular, with the ground
// height measured on the real field. A plate of the path needs a stand whose
// eye height is known, not a guess.
if (arg('probe', '') === '1') {
  const k = 2 * Math.floor(path.length / 4);
  const mx = path[k];
  const mz = path[k + 1];
  const nx = path[k + 2] - path[k - 2];
  const nz = path[k + 3] - path[k - 1];
  const nl = Math.hypot(nx, nz) || 1;
  const px = -nz / nl;
  const pz = nx / nl;
  console.log(`mid (${mx.toFixed(2)}, ${mz.toFixed(2)}) perpendicular (${px.toFixed(2)}, ${pz.toFixed(2)})`);
  for (const d of [-5, -4, -3, -2, 2, 3, 4, 5]) {
    const sx = mx + px * d;
    const sz = mz + pz * d;
    console.log(
      `  stand ${d > 0 ? '+' : ''}${d} m (${sx.toFixed(2)}, ${sz.toFixed(2)}) ground ${field.heightAt(sx, sz).toFixed(2)} m`
    );
  }
}
console.log('trail.path = [');
console.log('  ' + path.join(', ') + ',');
console.log('],');
// --smooth 1 re-lays the COMPOSITION's own polylines through a Catmull-Rom spline.
// The contour walk gives a vertex every few metres and the polyline is drawn STRAIGHT
// between them, which reads as a ruler with a V at every join. Resampling puts the
// vertices ON the curve: the corners round off. There is no step parameter - the step
// is the spline's own length divided by the segment budget (--segs), because the whole
// network shares TRAIL_MAX and a smoother line must not cost more segments.
//
// --fork-at N --fork-deg D --fork-bend B --fork-step M --fork-segs K lays a side track
// that peels off the smoothed trunk at vertex N, `D` degrees off the LINE it forks from
// (shallow on purpose: a perpendicular fork is the V the review called out) and bending
// `B` degrees each segment, so it curves away rather than stabbing. Its first point IS
// the trunk vertex, which is what lets the merge in world/habitat/trail.ts drop it.
if (arg('smooth', '') === '1') {
  const toPts = (flat) => {
    const o = [];
    for (let i = 0; i + 1 < flat.length; i += 2) o.push({ x: flat[i], y: flat[i + 1] });
    return o;
  };
  const at = (pts, i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  const crAt = (pts, s, u) => {
    const p0 = at(pts, s - 1);
    const p1 = at(pts, s);
    const p2 = at(pts, s + 1);
    const p3 = at(pts, s + 2);
    const u2 = u * u;
    const u3 = u2 * u;
    return {
      x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * u + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
      y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * u + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3)
    };
  };
  const samples = (pts, segs) => {
    const dense = [];
    let len = 0;
    let prev = crAt(pts, 0, 0);
    for (let s = 0; s + 1 < pts.length; s++) {
      for (let k = 1; k <= 24; k++) {
        const p = crAt(pts, s, k / 24);
        len += Math.hypot(p.x - prev.x, p.y - prev.y);
        dense.push({ d: len, p });
        prev = p;
      }
    }
    const out = [dense[0].p];
    let j = 0;
    for (let k = 1; k <= segs; k++) {
      const want = (len * k) / segs;
      while (j + 1 < dense.length && dense[j + 1].d < want) j++;
      const a = dense[j];
      const b = dense[Math.min(j + 1, dense.length - 1)];
      const f = b.d > a.d ? (want - a.d) / (b.d - a.d) : 0;
      out.push({ x: a.p.x + (b.p.x - a.p.x) * f, y: a.p.y + (b.p.y - a.p.y) * f });
    }
    return out.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
  };
  const flat = (o) => o.map((p) => `${p.x},${p.y}`).join(', ');
  // One Chaikin corner-cutting pass BEFORE the spline: the spline through the
  // wander vertices still turns 30 deg at the tightest one, and a 30 deg turn on a
  // 4 m chord is a corner at 8 m of view. Cutting every corner once halves them all
  // and leaves both ends where they were.
  const chaikin = (pts) => {
    if (pts.length < 3) return pts;
    const o = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      o.push({ x: 0.75 * pts[i].x + 0.25 * pts[i + 1].x, y: 0.75 * pts[i].y + 0.25 * pts[i + 1].y });
      o.push({ x: 0.25 * pts[i].x + 0.75 * pts[i + 1].x, y: 0.25 * pts[i].y + 0.75 * pts[i + 1].y });
    }
    o.push(pts[pts.length - 1]);
    return o;
  };
  const trunk = samples(chaikin(toPts(rules.path)), num('segs', 13));
  console.log(`smoothed trunk, ${trunk.length - 1} segments, spline length measured:`);
  console.log('  ' + flat(trunk));
  if (arg('fork-at', '') !== '') {
    const i = num('fork-at', 0);
    const deg = num('fork-deg', 24);
    const bend = num('fork-bend', 20);
    const stepM = num('fork-step', 3.4);
    const kseg = num('fork-segs', 3);
    const side = num('fork-side', 1);
    const a = at(trunk, i);
    const b = at(trunk, i + 1);
    const c = at(trunk, i - 1);
    let ang = Math.atan2(c.y - b.y, c.x - b.x) + (side * deg * Math.PI) / 180;
    let x = a.x;
    let y = a.y;
    const fork = [a];
    for (let s = 0; s < kseg; s++) {
      x += Math.cos(ang) * stepM;
      y += Math.sin(ang) * stepM;
      ang += (bend * Math.PI) / 180;
      fork.push({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
    }
    console.log(`fork off vertex ${i}, ${deg} deg off the line, bending ${bend} deg/seg, ${kseg} segments:`);
    console.log('  ' + flat(fork));
  }
}
