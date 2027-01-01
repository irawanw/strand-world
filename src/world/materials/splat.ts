/* splat.ts - the ground-material rules: one pure engine, CPU half.
 * Purpose: turn "what is this place" (slope, height, curvature, moisture, forest
 * density) into the handful of material layers the terrain shader should blend,
 * with weights. Every row of config/materials.ts carries its own bands, so the
 * landscape is data: a new biome is a new row, not a new branch here.
 * Inputs: a `SplatQuery` (see below) plus SPLAT_V1 and MATERIALS_V1. The
 * geometry half (slope, curvature) is derived from a HeightField by `queryAt`,
 * the field half (moisture, forest) from world/materials/fields.ts.
 * Outputs: `splatWeights` -> at most cfg.topK {layer, weight} pairs, weights
 * summing to 1, best first; `splatPrimary` -> the winner's layer index;
 * `splatInto` -> the same answer in two flat arrays (a worker writes these
 * straight into a texture without allocating); `bandScore`/`forestMask`/
 * `materialScore` are exported because the GLSL twin (shaders/lib/splat.glsl)
 * mirrors them line for line and the parity probe compares both.
 * Model: a material's score is the PRODUCT of its band memberships times a
 * preference nudge. A product (not a weighted sum) is what makes the rules
 * readable: fail one band and you are out, whatever your other bands say - which
 * is exactly why a 50 deg slope can never come back as grass, and why the bands
 * in the table have to be honest about the domain.
 * Invariants:
 *  - the output is deterministic and allocation-free on the `splatInto` path;
 *  - ties break to the LOWER layer index, so the answer never depends on the
 *    iteration order of a Map or on float noise in an unrelated channel;
 *  - a point where every band scores 0 (e.g. a 60 deg slope under water) still
 *    gets one layer with weight 1: the shader must never blend nothing;
 *  - band softness 0 means a HARD edge at that bound, and a bound at the domain
 *    minimum (slope 0, moisture 0, curvature -1) or Infinity (height ceiling)
 *    means "open there", never a ramp into the void.
 * How to change safely: this file and shaders/lib/splat.glsl are ONE function in
 * two languages - change both in the same commit, then run the parity probe
 * (CPU vs GPU at the same world points) and npm run shots. A new material is a config row + a pack layer + a rule band; nothing here changes. */

import { clamp, smoothstep } from '../../core/math';
import { MATERIALS_V1, type MaterialDef } from '../../config/materials';
import { realOn } from '../../config/realism';
import { finishTop } from './splatTop';
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';
import type { HeightField } from '../height/height';
import { warpQuery } from './warp';

/** Domain edges, so "this bound is the end of the domain" is explicit rather
 * than a magic number: a band that reaches an edge must not ramp past it (that
 * would fade cliff rock out on an overhang, and grass out at slope 0). Exported
 * because world/materials/splatTable.ts - the encoder that feeds the GLSL twin -
 * has to apply the identical open-side policy; two private copies drift. */
export const SLOPE_MIN = 0;
export const SLOPE_MAX = 90;
export const MOISTURE_MIN = 0;
export const MOISTURE_MAX = 1;
export const CURVATURE_MIN = -1;
export const CURVATURE_MAX = 1;
/** Sea level: the height a band's floor must be at or below to count as OPEN
 * downward (membership 1 all the way to the sea floor instead of a ramp). Every
 * row in the table starts at HEIGHT_V1.seaFloorM or at 0, because the terrain's
 * own floor is below both, and a band that ramps *up* from the water gives back
 * `heightSoftM` metres of altitude to no material at all: the coastal shelf ends
 * up scored at ~0.5 everywhere, which the blend normaliser amplifies into the
 * shoreline deciding the colour of ground 60 m above the sea. A row that starts
 * above sea level (a dune belt, say: [3, 20]) still gets its ramp. */
export const HEIGHT_FLOOR_M = 0;

/**
 * Band membership in [0,1]: 1 inside [lo, hi], ramping to 0 across `softLo`
 * below lo and `softHi` above hi. A softness of 0 (or a bound at +/-Infinity)
 * means the band is OPEN on that side: no ramp, membership 1 to the end.
 * The GLSL twin `splatBand` is the same four lines.
 */
export function bandScore(
  v: number,
  lo: number,
  softLo: number,
  hi: number,
  softHi: number,
): number {
  const low =
    softLo <= 0 || !Number.isFinite(lo)
      ? v >= lo
        ? 1
        : 0
      : smoothstep(lo - softLo, lo + softLo, v);
  const high =
    softHi <= 0 || !Number.isFinite(hi) ? 1 : 1 - smoothstep(hi - softHi, hi + softHi, v);
  return low * high;
}

/** Forest membership: `minV <= 0` means "any density is fine" (a hard 1), else a
 * ramp so a half-open woodland still counts as forest ground. */
export function forestMask(minV: number, forest: number, soft: number): number {
  if (minV <= 0) return 1;
  return smoothstep(minV - soft, minV + soft, forest);
}

/** The ramp half-width each band side gets: the row's own override if it has one,
 * else the global times `borderSoftScale`. Exported because
 * world/materials/splatTable.ts - the encoder that feeds the GLSL twin - resolves
 * the same four numbers; a wide border on one side splits cover from shading.
 * Per-row overrides are NOT scaled: each is a MEASURED policy width
 * (sand's 5 m keeps the shoreline a line, dirt's 0.3 curvature keeps a drainage
 * line a line, forest_floor's 0.12 moisture is why the canopy floor wins) - the
 * scale moves only the untuned texture border. */
export function bandSoftness(
  def: MaterialDef,
  cfg: SplatConfig,
): { slopeDeg: number; heightM: number; moisture: number; curvature: number } {
  const soft = def.rule.soft ?? {};
  const s = cfg.borderSoftScale;
  return {
    slopeDeg: soft.slopeDeg ?? cfg.slopeSoftDeg * s,
    heightM: soft.heightM ?? cfg.heightSoftM * s,
    moisture: soft.moisture ?? cfg.moistureSoft * s,
    curvature: soft.curvature ?? cfg.curvatureSoft * s,
  };
}


import type { SplatLayer, SplatQuery } from './splatQuery';

/** Re-exported for the many importers that have always read these two shapes from the
 * engine: a TYPE re-export, so the bake's inner loop pays nothing for it. */
export type { SplatLayer, SplatQuery };

/** One material's score: the band product. `add` is the worn path's local offset (docs/G13_HABITAT.md 4 H2): the call sites read it once, like the GPU's `trailScoreBoost`, so the shipped bake pays nothing for a path it does not have. A `realOnly` row (R3 CP3.1) leaves the live rule set through `rowPrefer` (world/materials/realRows.ts), which is 0 for it outside realism mode: the engine then answers exactly what it answered before those rows existed, so the live splat is byte-identical, and the GPU twin needs no term because splatTable.ts encodes the same 0 into `uMatPrefer`. */
export function materialScore(q: SplatQuery, def: MaterialDef, cfg: SplatConfig, add?: Readonly<Partial<Record<string, number>>>): number {
  const r = def.rule;
  // A row the running mode excludes is out of the rule set: it scores 0, which is the
  // answer the engine gave before the row existed, so the live splat is byte-identical -
  // and it costs no band maths, so the bake does not pay for rows it cannot place. The
  // flag is read off the row FIRST: the eight live rows must not pay a call, and the mode
  // is only read for a row that carries the flag. world/materials/realRows.ts is the twin
  // of this line for the GPU table (splatTable.ts), and the SAME policy.
  if (r.realOnly !== undefined && !realOn()) return 0;
  const soft = def.rule.soft ?? {};
  const {
    slopeDeg: slopeSoft,
    heightM: heightSoft,
    moisture: moistSoft,
    curvature: curvSoft,
  } = bandSoftness(def, cfg);
  const slope = bandScore(
    q.slopeDeg,
    r.slopeDeg[0],
    r.slopeDeg[0] <= SLOPE_MIN ? 0 : slopeSoft,
    r.slopeDeg[1],
    r.slopeDeg[1] >= SLOPE_MAX ? 0 : slopeSoft,
  );
  const height = bandScore(
    q.heightM,
    r.heightM[0],
    r.heightM[0] <= HEIGHT_FLOOR_M ? 0 : heightSoft,
    r.heightM[1],
    Number.isFinite(r.heightM[1]) ? heightSoft : 0,
  );
  const moisture = bandScore(
    q.moisture,
    r.moisture[0],
    r.moisture[0] <= MOISTURE_MIN ? 0 : moistSoft,
    r.moisture[1],
    r.moisture[1] >= MOISTURE_MAX ? 0 : moistSoft,
  );
  const curvature = bandScore(
    q.curvature,
    r.curvature[0],
    r.curvature[0] <= CURVATURE_MIN ? 0 : curvSoft,
    r.curvature[1],
    r.curvature[1] >= CURVATURE_MAX ? 0 : curvSoft,
  );
  const forest = forestMask(r.forestMin, q.forest, soft.forestMin ?? cfg.forestSoft);
  return slope * height * moisture * curvature * forest * (cfg.preference[def.id] ?? 1) + (add ? add[def.id] ?? 0 : 0);
}

/** Fill `scores` with every material's score for one query (no allocation). */
export function scoreAll(
  q: SplatQuery,
  cfg: SplatConfig,
  table: readonly MaterialDef[],
  scores: Float64Array,
): void {
  const add = cfg.scoreAdd; for (let i = 0; i < table.length; i++) scores[i] = materialScore(q, table[i]!, cfg, add);
}

// A runner-up lift tried in splatWeights was REVERTED: those weights feed the baked
// splat map AND scatter, and a lift steps a weight at the floor crossing (splat.test's
// anti-pop walk); the shader blends its second layer via GROUND_TWO_FLOOR.
/**
 * The top-`cfg.topK` layers by score, normalised to 1, best first. Selection is a
 * straight insertion pass over the table (8 rows, cheaper than sorting and it
 * keeps the tie-break: strictly-greater means the lower index wins a tie).
 * Layers under `weightFloor` of the winner are dropped, which is what keeps a
 * 0.02 contribution from costing a texture fetch on the GPU.
 */
export function splatWeights(
  q: SplatQuery,
  cfg: SplatConfig = SPLAT_V1,
  table: readonly MaterialDef[] = MATERIALS_V1,
): SplatLayer[] {
  const add = cfg.scoreAdd; const best: { layer: number; score: number }[] = [];
  for (let i = 0; i < table.length; i++) {
    const s = materialScore(q, table[i]!, cfg, add);
    if (s <= 0) continue;
    let at = best.length;
    while (at > 0 && best[at - 1]!.score < s) at--;
    if (at < cfg.topK) {
      best.splice(at, 0, { layer: i, score: s });
      if (best.length > cfg.topK) best.pop();
    }
  }
  if (best.length === 0) return [{ layer: 0, weight: 1 }]; // nowhere fits: grass
  const winner = best[0]!.score;
  const kept = best.filter((b) => b.score >= winner * cfg.weightFloor);
  const sum = kept.reduce((a, b) => a + b.score, 0);
  return kept.map((b) => ({ layer: b.layer, weight: b.score / sum }));
}


/** The layer that owns the pixel: what scatter, tint and debug maps want. */
export function splatPrimary(
  q: SplatQuery,
  cfg: SplatConfig = SPLAT_V1,
  table: readonly MaterialDef[] = MATERIALS_V1,
): number {
  const add = cfg.scoreAdd; let bestLayer = 0;
  let bestScore = 0;
  for (let i = 0; i < table.length; i++) {
    const s = materialScore(q, table[i]!, cfg, add);
    if (s > bestScore) {
      bestScore = s;
      bestLayer = i;
    }
  }
  return bestLayer;
}

/** Scratch for the allocation-free path: one score row plus one taken mask. */
let scoreScratch = new Float64Array(MATERIALS_V1.length);
let takenScratch = new Uint8Array(MATERIALS_V1.length);
let candScratch = new Int32Array(MATERIALS_V1.length);

/**
 * Flat-array form for a worker: writes up to `max` layer indices and their
 * normalised weights - best first, the same order `splatWeights` returns - and
 * reports how many it wrote. Scores and the taken mask are module scratch, so
 * baking a 256x256 splat map allocates nothing per texel.
 */
export function splatInto(
  q: SplatQuery,
  layers: Int32Array,
  weights: Float32Array,
  max: number,
  cfg: SplatConfig = SPLAT_V1,
  table: readonly MaterialDef[] = MATERIALS_V1,
): number {
  if (scoreScratch.length < table.length) {
    scoreScratch = new Float64Array(table.length);
    takenScratch = new Uint8Array(table.length);
    candScratch = new Int32Array(table.length);
  }
  takenScratch.fill(0, 0, table.length);
  scoreAll(q, cfg, table, scoreScratch);
  // A row is only ever picked with a score strictly above the best so far, which starts
  // at 0, so a row scored 0 - under water, or excluded by the running mode (realRows.ts) -
  // can never be chosen. Collecting the candidates once keeps the `max` passes below at a
  // few iterations instead of the whole table, which is what keeps the bake's cost flat as
  // the table grows (11 rows since R3 CP3.1, 3 of them outside the live mode).
  let nc = 0;
  let winner = 0;
  for (let i = 0; i < table.length; i++) {
    const s = scoreScratch[i]!;
    if (s <= 0) continue;
    candScratch[nc++] = i;
    if (s > winner) winner = s;
  }
  if (winner <= 0) return finishTop(layers, weights, 0, 0);
  const floor = winner * cfg.weightFloor;
  // `max` passes over the candidates: cheaper than sorting, and `s > bs` (strict) keeps
  // the tie-break identical to splatWeights - the lower layer index wins.
  let n = 0;
  let sum = 0;
  for (let pass = 0; pass < max; pass++) {
    let bi = -1;
    let bs = 0;
    for (let k = 0; k < nc; k++) {
      const i = candScratch[k]!;
      const s = scoreScratch[i]!;
      if (!takenScratch[i] && s >= floor && s > bs) {
        bs = s;
        bi = i;
      }
    }
    if (bi < 0) break;
    takenScratch[bi] = 1;
    layers[n] = bi;
    weights[n] = bs;
    sum += bs;
    n++;
  }
  // (The runner-up lift was removed - see the splatWeights note.)
  return finishTop(layers, weights, n, sum);
}

/** Slope in degrees from the height field, central difference over `stepM`.
 * Only `heightAt` is read, so a test can hand this a ramp or a step. */
export function slopeDegAt(
  height: Pick<HeightField, 'heightAt'>,
  x: number,
  z: number,
  stepM: number,
): number {
  const dx =
    (height.heightAt(x + stepM, z) - height.heightAt(x - stepM, z)) / (2 * stepM);
  const dz =
    (height.heightAt(x, z + stepM) - height.heightAt(x, z - stepM)) / (2 * stepM);
  return (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
}

/** Normalised curvature, POSITIVE = convex (crest, shoulder), negative = concave
 * (hollow, bowl) - the sign the material rules are written against. The discrete
 * Laplacian of a surface of radius R is 2/R, so scaling by `curvatureSatM` puts
 * +/-1 at a curvature radius of about `curvatureSatM` / 2 metres. */
export function curvatureAt(
  height: Pick<HeightField, 'heightAt'>,
  x: number,
  z: number,
  stepM: number,
  curvatureSatM: number,
): number {
  const h = height.heightAt(x, z);
  // Negated Laplacian: a crest has a negative Laplacian, and a crest is convex.
  const lap =
    (4 * h -
      height.heightAt(x + stepM, z) -
      height.heightAt(x - stepM, z) -
      height.heightAt(x, z + stepM) -
      height.heightAt(x, z - stepM)) /
    (stepM * stepM);
  return clamp(lap * curvatureSatM, -1, 1);
}

/** What `queryAt` needs from world/materials/fields.ts (MaterialFields is the
 * production implementation; the shape keeps the splat testable without noise). */
export interface FieldProbe {
  moistureAt(x: number, z: number, reliefM?: number, heightM?: number): number;
  /** optional split (MaterialFields): vegetation wetness + the ground wetness built
   * from it, so a query pays the weather/relief sample once */
  vegMoistureAt?(x: number, z: number, reliefM?: number, heightM?: number): number;
  groundMoisture?(x: number, z: number, raw: number): number;
  forestAt(x: number, z: number, slopeDeg: number, heightM?: number): number;
}

/** Everything the rules need at one world point: five height samples plus the
 * two material fields, with the border warp (world/materials/warp.ts) applied to
 * all four inputs the bands threshold on - slope and height get the landform-scale
 * sine bend plus the 6 m / 25 m fray, curvature and moisture only the fray (their
 * own fields already vary at landform scale). `forest` keeps the TRUE slope: the
 * canopy cut is about what stands there, not about which texture wins, and the
 * shader applies the same cut before its own warp. */
export function queryAt(
  height: Pick<HeightField, 'heightAt' | 'clearAt' | 'bandM'>,
  fields: FieldProbe,
  x: number,
  z: number,
  cfg: SplatConfig = SPLAT_V1,
): SplatQuery {
  const step = cfg.sampleStepM;
  /* FIVE unique taps, evaluated once. slopeDegAt + curvatureAt + moistureAt
   * + canopyAt each re-sampled these exact points - 11 heightAt calls per query
   * before, 5 now. The slope/curvature arithmetic below is copied term for term
   * from those two functions (same tap order, same associativity), so every
   * output is BIT-IDENTICAL to the old chain; the rawAt side channels (lastC)
   * stay correct because each heightAt call is self-contained. */
  const h0 = height.heightAt(x, z);
  const hpx = height.heightAt(x + step, z);
  const hmx = height.heightAt(x - step, z);
  const hpz = height.heightAt(x, z + step);
  const hmz = height.heightAt(x, z - step);
  const dx = (hpx - hmx) / (2 * step);
  const dz = (hpz - hmz) / (2 * step);
  const slopeDeg = (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
  // Negated Laplacian, as curvatureAt: a crest has a negative Laplacian.
  const lap = (4 * h0 - hpx - hmx - hpz - hmz) / (step * step);
  const curvature = clamp(lap * cfg.curvatureSatM, -1, 1);
  const veg = fields.vegMoistureAt?.(x, z, undefined, h0);
  const moisture =
    veg !== undefined && fields.groundMoisture
      ? fields.groundMoisture(x, z, veg)
      : fields.moistureAt(x, z, undefined, h0);
  const w = warpQuery(
    { slopeDeg, heightM: height.bandM?.(h0) ?? h0, curvature, moisture, ...(veg === undefined ? {} : { vegMoisture: veg }) },
    x,
    z,
    cfg
  );
  const sand = height.clearAt?.(x, z) ?? 0;
  return {
    slopeDeg: w.slopeDeg,
    heightM: w.heightM,
    curvature: w.curvature,
    moisture: w.moisture,
    ...(w.vegMoisture === undefined ? {} : { vegMoisture: w.vegMoisture }),
    forest: fields.forestAt(x, z, slopeDeg, h0),
    ...(sand > 0 ? { sand } : {})
  };
}
