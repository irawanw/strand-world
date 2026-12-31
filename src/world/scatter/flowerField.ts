/* world/scatter/flowerField.ts - the meadow COMPOSITION as a pure function:
 * where each flower species grows, at three nested scales
 * (docs/G10_FLOWERS.md "The rule"). PURE data (no three.js), deterministic per
 * (seed, x, z), unit-tested, and cheap enough to run per 2 m cell at bake time.
 *
 *   weight(species, cell) = habitat(cell) x max(drift(cell) x patch(cell), site(cell))
 *
 * `habitat` is the terrain bands times the co-location gain, and `site` is how far
 * inside a co-location rule the point is (H5, docs/G13_HABITAT.md 5): the ground
 * against a stone or just off a trail is a place the species grows even where its
 * drift ribbon never reached. A row with no rules has site 0, so the shipped map
 * multiplies exactly the three scales this file has always had.
 *
 * The ribbon trick (the "no direction field" hint): sample 3D noise with HEIGHT
 * as the middle axis. Height changes fast across a slope and slowly along it,
 * so the iso-band stretches along the CONTOUR by itself; flat ground gets round
 * patches, which is also right. There is no direction field, so there are no
 * seams and no flips. `warp2` first breaks up the straight runs.
 *
 * Inputs: worldSeed, the cell centre (x, z) and the terrain answer at that
 * point (the SAME SplatQuery the ground paints with, plus the height gradient
 * for the sun-facing term). Outputs: three weights in 0..1 and, from them, the
 * species a cell hosts.
 *
 * Invariants:
 * - weights are 0 outside the habitat bands and for an unplanted species, so a
 *   parked species (yarrow today) is never picked, baked or drawn;
 * - every gate is a smoothstep, so a drift has no iso-contour to pop on;
 * - the noise objects are memoised per (seed, purpose): same seed -> same field,
 *   and the draw order in forbs.ts is untouched by this file;
 * - `cfg.enabled === false` short-circuits to [0,0,0] and the caller keeps the
 *   old fixed-share clumps, so the shipped world is byte-identical.
 * How to change safely: numbers live in config/flowerComposition.ts (4a rule:
 * no number in a rule function). Re-run tools/flower_map.mjs (node only) after
 * any change; it prints the shares and the drift length/width the doc gates on. */
import { clamp, smoothstep } from '../../core/math';
import { band, type Band } from '../habitat/band';
import { habitatAt as habitatModuleAt } from '../habitat/habitat';
import {
  habitatRecordFrom,
  colocateGain,
  colocatePresence,
  type CoLocationDistances,
  type HabitatRecord,
  type TerrainFields
} from '../habitat/record';
import { hashString, rngStream } from '../../core/rng';
import { Simplex2, Simplex3 } from '../noise/simplex';
import { warp2 } from '../noise/fields';
import { FLOWER_COMPOSITION_V1, type FlowerComposition, type SpeciesComposition } from '../../config/flowerComposition';
import type { ForbSpecies } from './forbs';

/** The terrain answer one cell needs. A subset of SplatQuery plus the height
 * gradient (dh/dx, dh/dz), which the cell bake already computes for the seat. */
/** The cell the splat query hands the field: the habitat module's terrain
 * fields, under the name this file's callers use. One list, one set of units. */
export type FlowerCell = TerrainFields;

/** Species order, fixed by ForbSpecies: 0 dandelion, 1 daisy, 2 yarrow,
 * 3 poppy, 4 grassPlume (R2 CP2.7, docs/realism/R2_grass.md). */
const SPECIES = ['dandelion', 'daisy', 'yarrow', 'poppy', 'grassPlume'] as const;

/** Noise objects are pure functions of (seed, purpose), so building them once
 * and reusing them is both faster (a 2 m cell would otherwise rebuild six
 * permutation tables) and identical in output. */
const noise3 = new Map<string, Simplex3>();
const noise2 = new Map<string, Simplex2>();
function driftNoise(seed: number, name: string): Simplex3 {
  const k = `${seed}|drift|${name}`;
  let n = noise3.get(k);
  if (!n) {
    n = new Simplex3(seed ^ hashString(`flower-drift-${name}`));
    noise3.set(k, n);
  }
  return n;
}
function patchNoise(seed: number, name: string): Simplex3 {
  const k = `${seed}|patch|${name}`;
  let n = noise3.get(k);
  if (!n) {
    n = new Simplex3(seed ^ hashString(`flower-patch-${name}`));
    noise3.set(k, n);
  }
  return n;
}
function warpNoise(seed: number): Simplex2 {
  const k = `${seed}|warp`;
  let n = noise2.get(k);
  if (!n) {
    n = new Simplex2(seed ^ hashString('flower-warp'));
    noise2.set(k, n);
  }
  return n;
}
/** scratch for warp2 (module-level: the field runs per cell, and a fresh
 * array per call would be the hot allocation). */
const warpOut: number[] = [0, 0];

/* band() moved to world/habitat/band.ts on 11-08 (docs/G13_HABITAT.md 3b) so
 * the forb field, the sward, the bushes and the trail all answer for one patch
 * of ground with one ramp. Re-exported: the flower tools and tests import it
 * from here, and the body is the same function, moved. */
export { band };
export type { Band };

/** Scale 1: what the terrain suits this species - the habitat module's product
 * over this species' four bands, in the same order the local version used
 * (moisture, sun, curvature, slope), times the co-location product for whatever
 * the caller measured (H5, docs/G13_HABITAT.md 5: daisy at the rock, yarrow off
 * the trail). `habitatRecordFrom` fills an unmeasured distance as "unknown" and
 * `colocateGain` reads unknown as exactly 1, and a species row with no rules is
 * skipped before that - so the shipped field, whose caller measures nothing,
 * multiplies exactly the four factors the old body did. That double identity is
 * the reason the field is pixel-identical across both moves. The sward-height
 * gate is still parked (the sward is not in SplatQuery yet). */
export function habitatAt(
  c: FlowerCell,
  s: SpeciesComposition,
  cfg: FlowerComposition,
  near: CoLocationDistances = {}
): number {
  return habitatAtRecord(habitatRecordFrom(c, 0.5, near), s, cfg);
}

/** The same product from a record the caller already built - the weights loop
 * measures the ground once per cell, not once per species. */
export function habitatAtRecord(
  rec: HabitatRecord,
  s: SpeciesComposition,
  cfg: FlowerComposition
): number {
  const ground = habitatModuleAt(rec, s, { sunFacingRad: cfg.sunFacingRad });
  return s.colocate ? ground * colocateGain(rec, s.colocate) : ground;
}

/** Is this point a SITE for the species, whatever the drift ribbon says: 1 at the
 * thing it co-locates with, 0 past the reach (world/habitat/record.ts
 * `colocatePresence`). 0 for a row with no rules, which is every shipped row, so
 * the field's product keeps its old shape exactly. */
function siteAt(rec: HabitatRecord, s: SpeciesComposition): number {
  return s.colocate ? colocatePresence(rec, s.colocate) : 0;
}

/** One cell and one species: everything a scale function reads. The scales
 * share it, so each takes one argument instead of eight. */
export interface FlowerQuery {
  readonly seed: number;
  readonly name: (typeof SPECIES)[number];
  readonly x: number;
  readonly z: number;
  readonly cell: FlowerCell;
  readonly s: SpeciesComposition;
  readonly cfg: FlowerComposition;
  /** what the caller measured about this point (trail, rock, ...); empty = the
   * species' co-location rules stay silent, which is the shipped field */
  readonly near: CoLocationDistances;
}

/** The query for one (cell, species); `s` is that species' row of the map. */
export function flowerQuery(
  seed: number,
  name: (typeof SPECIES)[number],
  x: number,
  z: number,
  cell: FlowerCell,
  cfg: FlowerComposition = FLOWER_COMPOSITION_V1,
  near: CoLocationDistances = {}
): FlowerQuery {
  return { seed, name, x, z, cell, s: cfg.species[name], cfg, near };
}

/** The domain warp that breaks up straight contour runs: the same offsets for
 * every species, so the species drift inside the SAME warped space. */
function warpXY(q: FlowerQuery): readonly [number, number] {
  warp2(warpNoise(q.seed), q.x, q.z, 1 / q.cfg.warpWavelengthM, q.cfg.warpAmpM, warpOut);
  return [warpOut[0]!, warpOut[1]!] as const;
}

/** Scale 2: the contour ribbon alone, 0 outside and 1 inside. Exported because
 * the doc's composition target (drifts at least 3x as long as wide above 10
 * degrees) is a statement about the DRIFT, and tools/flower_map.mjs prints it. */
export function driftAt(q: FlowerQuery): number {
  const w = warpXY(q);
  const longM = q.s.driftLongM * q.cfg.driftScale;
  /* X and Z are coarser than HEIGHT by driftLongStretch, so the ground decides
   * where the band is and X/Z only bend it slowly; at stretch 1 the noise turns
   * over along the contour every longM and the ribbon breaks into blobs. */
  const stretchM = longM * q.cfg.driftLongStretch;
  const v = driftNoise(q.seed, q.name).value(w[0] / stretchM, q.cell.h / q.s.driftBandHM, w[1] / stretchM);
  return smoothstep(q.s.driftCover, q.s.driftCover + q.s.driftEdge, v * 0.5 + 0.5);
}

/** Scale 3: the holes and dense spots INSIDE a drift, 3-10 m across. */
export function patchAt(q: FlowerQuery): number {
  const w = warpXY(q);
  const v = patchNoise(q.seed, q.name).value(w[0] / q.s.patchM, q.cell.h / q.cfg.patchBandHM, w[1] / q.s.patchM);
  return smoothstep(q.s.patchCover, q.s.patchCover + q.cfg.patchEdge, v * 0.5 + 0.5);
}

/** Scales 2+3 together: outside a drift, `stragglerRate` still allows a plant,
 * so a drift has a loose edge instead of a border.
 *
 * `site` (H5) counts as being inside a drift AT the thing the species co-locates
 * with, and only there: the ribbon still has to reach the open ground, and the
 * patch scale still decides where inside the ring a clump actually sits - so a
 * rock wears a dappled ring rather than a solid disc of one species. 0 keeps this
 * exactly the function it was. */
function driftPatchAt(q: FlowerQuery, site = 0): number {
  const drift = Math.max(driftAt(q), site);
  return patchAt(q) * (drift + (1 - drift) * q.s.stragglerRate);
}

/** The five species' weights at one cell, each 0..1, in ForbSpecies order.
 * `near` is what the caller measured about the cell - the distance to the worn
 * path, to a stone - and it only matters to a map whose rows carry co-location
 * rules, which is the habitat composition, not the shipped table. */
export function flowerWeightsAt(
  seed: number,
  x: number,
  z: number,
  c: FlowerCell,
  cfg: FlowerComposition = FLOWER_COMPOSITION_V1,
  near: CoLocationDistances = {}
): readonly [number, number, number, number, number] {
  const out: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  if (!cfg.enabled) return out;
  /* flowers grow on LAND: the wettest flattest cells in this world are tidal
   * flats below sea level and the moisture + hollow gates love them, so every
   * cell under `minAboveSeaM` (the splash zone) stays bare. */
  if (c.h < cfg.minAboveSeaM) return out;
  /* one record for the cell, four species reading it - the ground is measured
   * once, which is also what keeps the CPU bake inside its cell budget. */
  const rec = habitatRecordFrom(c, 0.5, near);
  for (let i = 0; i < SPECIES.length; i++) {
    const name = SPECIES[i]!;
    const s = cfg.species[name];
    if (!s.planted) continue;
    const hab = habitatAtRecord(rec, s, cfg);
    if (hab <= 0) continue;
    const q: FlowerQuery = { seed, name, x, z, cell: c, s, cfg, near };
    /* the ribbon decides where in the OPEN the species grows; a site (the ground
     * against a stone, just off the trail) counts as ribbon there, whatever the
     * noise says. With no co-location rules `site` is 0 and this is the old
     * product, term for term. */
    out[i] = clamp(hab * driftPatchAt(q, siteAt(rec, s)) * cfg.density, 0, 1);
  }
  return out;
}

/** The species one cell hosts, or -1 for none. One draw from `rngStream`, the
 * interval it lands in inside the summed weights: the MIX comes from the map,
 * not from a fixed share. The total chance is capped at `clumpRateMax`. */
export function pickFlowerSpecies(
  seed: number,
  cellX: number,
  cellZ: number,
  w: readonly [number, number, number, number, number],
  cfg: FlowerComposition = FLOWER_COMPOSITION_V1
): ForbSpecies | -1 {
  const total = Math.min(w[0] + w[1] + w[2] + w[3] + w[4], cfg.clumpRateMax);
  if (total <= 0) return -1;
  const rng = rngStream(seed, 'flower-pick', cellX, cellZ);
  if (rng() >= total) return -1;
  /* Roll inside the SUM of the weights (not the cap): a species whose weight
   * is 0 has a 0-length interval, so it can never be the answer. With the
   * fifth weight 0 (the shipped table) this is the same roll on the same sum
   * as before CP2.7 - byte-identical draws. */
  const sum = w[0] + w[1] + w[2] + w[3] + w[4];
  const roll = rng() * sum;
  if (roll < w[0]) return 0;
  if (roll < w[0] + w[1]) return 1;
  if (roll < w[0] + w[1] + w[2]) return w[2] > 0 ? 2 : -1;
  if (roll < w[0] + w[1] + w[2] + w[3]) return w[3] > 0 ? 3 : -1;
  return w[4] > 0 ? 4 : -1;
}

/** Two Gaussian offsets (Box-Muller) for a clump, clamped to `maxM` from the
 * centre so a plant never spills into the next cell (a plant drawn by cell A
 * and culled by cell B would blink at the window edge). */
export function clumpGaussian(
  rng: () => number,
  sigmaM: number,
  maxM: number
): readonly [number, number] {
  const u1 = Math.max(rng(), 1e-6);
  const u2 = rng();
  const r = Math.sqrt(-2 * Math.log(u1)) * sigmaM;
  const a = u2 * Math.PI * 2;
  const rr = Math.min(r, maxM);
  return [Math.cos(a) * rr, Math.sin(a) * rr] as const;
}
