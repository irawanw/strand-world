/* oakSites.ts - PT.8a: habitat oak sites for the ProcThreeTree forest (pure data).
 * Purpose: replace the old fbm>0.5 forest mask (rtlab/scene.ts policyTrees) with
 * HABITAT as the decider: a jittered 5.5 m candidate grid (same step/jitter hashes
 * as policyTrees, so density and site positions stay comparable) where a site is
 * kept when hash3(ix,iz,3) < habitatScore x patchMod x keepMax. The low-freq fbm
 * "woodland patch" band (SCENE_POLICY.treeForestScale wavelength) only MODULATES
 * survival - glades and edges - it never decides alone.
 * Inputs: a HeightField probe, the splat FieldProbe, a FieldRecordIndex (trail
 * shape + rock distance; null members are fine and read as "unknown"), and opts
 * (seed, candidate extent rectangle, the oak layer + frame, sea/setback,
 * ecology rows). PT.8c2: the extent is the DEM window (all habitat land), not
 * a disc - a disc boundary showed as a hard straight forest edge from the air.
 * Outputs: Float32Array stride 6 records [x, y, z, yaw, scale, variant] - the exact
 * layout forestRecords emits, so fieldForestSetup/PtPool consume it unchanged.
 *   y is heightAt ground; yaw = hash3(ix,iz,21)*2pi (the forestRecords hash);
 *   scale is the intended tree size relative to the 12 m PT recipe height, from
 *   standEcology's cohort age (older patches taller; edges smaller via the patch
 *   modulation) times the old per-site size jitter (hash3 seed 11).
 * Invariants: deterministic (same seed+inputs = same bytes); no site below
 * seaLevel+shoreSetbackM; no site at slopeDeg >= 38 (the layer band reaches 0
 * there and the explicit early-out agrees); no site inside the trail core or the
 * rock crown radius (the layer's co-location gains are 0 there); no three.js, no
 * config import (the layer/frame/rows arrive as parameters).
 * How to change safely: keep the hash seeds (1,2 jitter / 3 keep / 11 size / 21 yaw)
 * - forestRecords parity is the density baseline the tests pin. The expensive
 * fieldRecordAt runs only on candidates that pass the cheap prefilter (sea level,
 * patch band, keep hash) - order matters for the <1.5 s worker budget. */
import type { HeightField } from '../height/height';
import type { FieldProbe } from '../materials/splat';
import { fieldRecordAt, type FieldRecordIndex } from '../habitat/fieldRecord';
import { trailDistanceM } from '../habitat/trail';
import { habitatScore, type HabitatLayer } from '../habitat/composition';
import type { HabitatFrame } from '../habitat/habitat';
import { ecologyContext, type EcologyRows } from './standEcology';
import { fbm, hash3 } from '../noise/hashNoise';
import { isBeachAt, type BeachProbe } from '../shoreSetback';

/* hash3/fbm come from world/noise/hashNoise - the SAME jitter/policy hash the
 * rtlab forest mask uses (seeds 1/2 jitter, 3 keep, 21 yaw), shared so the two
 * site generators cannot drift. */

/** Slope probe span on the wood path, metres. */
const SLOPE_TAP_M = 12;
/** Nothing stands on steeper ground unless its row says so, degrees. */
export const STEEP_DEG = 38;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smooth01 = (v: number): number => { const t = clamp01(v); return t * t * (3 - 2 * t); };

/** Chance a plant of this layer may stand at a point, by what the map says covers it (1 where nobody looked). */
export function landShare(height: Pick<HeightField, 'treesAt' | 'clearAt'>, land: HabitatLayer['land'], x: number, z: number): number {
  const t = land ? height.treesAt?.(x, z) ?? -1 : -1;
  if (t < 0) return 1;
  const brush = smooth01((t - 0.02) / 0.16);
  if (land === 'brush') return brush;
  // a film of grass over sand carries nothing tall
  return (1 - brush) * (1 - smooth01((height.clearAt?.(x, z) ?? 0) / 0.5));
}

export interface OakSitesOpts {
  readonly seed: number;
  /** candidate extent [minX, minZ, maxX, maxZ], metres (the DEM window in the
   * shipped game; a rect around the forest centre when there is no DEM) */
  readonly extent: readonly [number, number, number, number];
  /** candidate lattice step, metres (5.5 = SCENE_POLICY.treeStep) */
  readonly stepM: number;
  /** woodland-patch band wavelength, metres (SCENE_POLICY.treeForestScale) */
  readonly patchScaleM: number;
  readonly layer: HabitatLayer;
  readonly frame: HabitatFrame;
  readonly seaLevelM: number;
  readonly shoreSetbackM: number;
  /** GROUND-V2 ("no oak/bush/flower on beach"): the same 8-sample circle beach
   * probe the forest stand uses. Absent leaves the old height-only rule untouched. */
  readonly shoreProbe?: BeachProbe;
  /** probability cap on the keep test (1 = the layer score is the whole gate).
   * PT.8h: density is habitat-only here (no positional falloff - the fixed-
   * centre taper made fly-away areas 7% forest); draw-time thinning by
   * camera distance happens in fieldForestSetup's cell repack instead. */
  readonly keepMax: number;
  /** hard cores, metres: no site with trailDistM below this (0 = off) */
  readonly trailCoreM: number;
  /** hard core, metres: no site with rockDistM below this (0 = off) */
  readonly rockCoreM: number;
  /** score lattice step, metres: habitatScore is evaluated on this coarse grid
   * (0 = exact per candidate). The PT.8a budget path: 50 m keeps the full
   * DEM extent inside the worker's ~3 s budget; bands are soft trapezoids, so
   * a bilinear score loses nothing the eye can see. Sea/slope/trail/rock hard
   * rules stay EXACT per candidate regardless. */
  readonly latticeM: number;
  readonly eco: EcologyRows;
  /** PT.10b: lattice-index salt, so two species on the same lattice do not share
   * jitter/keep/size hashes (0 = the oak stream, bit-identical to before). */
  readonly latticeSalt?: number;
  /** PT.10b: jitter amplitude as a fraction of the step (default 0.9, the oak
   * value). 0 = no jitter. */
  readonly jitter?: number;
  /** PT.10b: reshapes the habitat score per candidate, e.g. hazel's edge band
   * (absent = the layer score as-is). */
  readonly scoreMod?: (score: number, x: number, z: number) => number;
  /** PT.10e: a straggler FLOOR on the keep probability (the DriftPatchRules
   * stragglerRate meaning: a few singles outside every drift). The hard rules
   * (sea, slope >= 38, trail core, rock core) still apply - the floor only
   * lifts the habitat x patch product. 0/absent = the old pure product. */
  readonly keepFloor?: number;
  /** the floor holds only where the layer could live at all: no banana on a cold mountain (absent = anywhere) */
  readonly floorInHabitat?: boolean | undefined;
  /** PT.10g: patch-mask FLOOR (default 0.25 = the oak value, bit-identical).
   * Ground species pass 0 for a HARD mask: empty ground between patches. */
  readonly patchFloor?: number;
  /** PT.10g: patch-mask cut on the fbm patch field (default 0.35 = oak). */
  readonly patchCut?: number;
  /** patch-noise seed offset (default 0 = the oak field). Ground species pass
   * their purpose salt so each species gets its OWN patch layout - with one
   * shared field every species piled into the same spots and left the same
   * gaps (12-15 planner probe: Clark-Evans R 0.04-0.13). */
  readonly patchSalt?: number;
  /** lattice index of the first column and row (scatter/treeBlocks.ts): hashes read the global index, so a
   * wood made square by square is the wood made in one pass. Absent = 0, 0. */
  readonly i0?: readonly [number, number];
  /** origin of the coarse score lattice; absent = the extent's corner. */
  readonly lat0?: readonly [number, number];
  /** 12-31 real habitat: cover (0..1 of the grid) and the species index at a site (woodMap.ts). It
   *  REPLACES the layer score and the patch mask; sea, beach, slope and trail rules still apply.
   *  The species goes to record float 5. Needs latticeM > 0. */
  readonly wood?: { cover: (x: number, z: number, y: number) => number;
    species: (x: number, z: number, y: number, ix: number, iz: number) => number; steepDeg?: number | undefined };
}

/** Trail bounding box + 4 m margin, null without a trail. */
function trailBounds(index: FieldRecordIndex): readonly [number, number, number, number] | null {
  if (!index.trail) return null;
  const p = index.trail.points, b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < p.length; i += 2) {
    b[0] = Math.min(b[0], p[i]!); b[2] = Math.max(b[2], p[i]!);
    b[1] = Math.min(b[1], p[i + 1]!); b[3] = Math.max(b[3], p[i + 1]!);
  }
  return [b[0] - 4, b[1] - 4, b[2] + 4, b[3] + 4];
}

/** Ground slope from two more height taps, degrees. */
function tapSlopeDeg(height: Pick<HeightField, 'heightAt'>, x: number, z: number, h0: number): number {
  return Math.atan(Math.hypot(height.heightAt(x + SLOPE_TAP_M, z) - h0,
    height.heightAt(x, z + SLOPE_TAP_M) - h0) / SLOPE_TAP_M) * 180 / Math.PI;
}

/** PT.10g: generalised patch mask. Defaults (pf 0.25, cut 0.35) reproduce the oak curve exactly;
 *  ground species pass pf 0 + their patchCover cut. */
function patchMask(o: OakSitesOpts, x: number, z: number): number {
  const patch = fbm(x / o.patchScaleM, z / o.patchScaleM, o.seed + (o.patchSalt ?? 0)), pf = o.patchFloor ?? 0.25;
  return pf + (1 - pf) * smooth01((patch - (o.patchCut ?? 0.35)) / 0.3);
}

/**
 * Habitat oak sites as stride-6 records (x, y, z, yaw, scale, species).
 * With latticeM > 0 the habitat score is sampled on a coarse lattice and bilinearly
 * interpolated per candidate; sea level, slope, trail core and rock core stay exact
 * per candidate (trail distance only near the trail's bounding box + margin, where
 * the co-location gain can differ from 1).
 */
export function oakSites(height: Pick<HeightField, 'heightAt' | 'clearAt' | 'treesAt'>,
  fields: FieldProbe, index: FieldRecordIndex, o: OakSitesOpts): Float32Array {
  const steep = (o.wood ? o.wood.steepDeg : o.layer.steepDeg) ?? STEEP_DEG;
  const [minX, minZ, maxX, maxZ] = o.extent;
  const step = o.stepM, seaMin = o.seaLevelM + o.shoreSetbackM;
  const ctx = ecologyContext((x, z) => height.heightAt(x, z), o.seed, o.eco);
  // Coarse lattice (node score/slope/height cover the extent + one node halo).
  // The exact path (latticeM = 0) evaluates the record per candidate instead.
  const latM = o.latticeM > 0 ? o.latticeM : step;
  const [ox, oz] = o.i0 ?? [0, 0], [latX, latZ] = o.lat0 ?? [minX, minZ];
  const latNx = Math.ceil((maxX - latX) / latM) + 2;
  const latNz = Math.ceil((maxZ - latZ) / latM) + 2;
  const latS = o.latticeM > 0 ? new Float32Array(latNx * latNz) : null;
  const latSlope = o.latticeM > 0 ? new Float32Array(latNx * latNz) : null;
  const latH = o.latticeM > 0 ? new Float32Array(latNx * latNz) : null;
  if (latS && latSlope && latH) {
    for (let j = 0; j < latNz; j++) for (let i = 0; i < latNx; i++) {
      const nx2 = latX + i * latM, nz2 = latZ + j * latM;
      const k = j * latNx + i;
      // PT.8c2 budget: over the full DEM window most lattice nodes are ocean -
      // a single height tap rejects them (score 0) without the full record
      // (the record's slope/moisture/curvature taps dominate the lattice
      // build). Shore candidates still get the exact heightAt check below.
      const h0 = height.heightAt(nx2, nz2);
      if (o.wood) { // the wood map needs only the slope: two more taps, not a full record
        latH[k] = h0;
        latSlope[k] = h0 < seaMin - 1 ? 0 : tapSlopeDeg(height, nx2, nz2, h0);
        continue;
      }
      if (h0 < seaMin - 1) { latS[k] = 0; latSlope[k] = 0; latH[k] = h0; continue; }
      const rec = fieldRecordAt(height, fields, index, nx2, nz2);
      latS[k] = habitatScore(rec, o.layer, o.frame);
      latSlope[k] = rec.slopeDeg;
      latH[k] = rec.heightM;
    }
  }
  const bilinear = (arr: Float32Array, x: number, z: number): number => {
    const fx = (x - latX) / latM, fz = (z - latZ) / latM;
    const ix = Math.min(latNx - 2, Math.max(0, Math.floor(fx))), iz = Math.min(latNz - 2, Math.max(0, Math.floor(fz)));
    const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz));
    const s00 = arr[iz * latNx + ix]!, s10 = arr[iz * latNx + ix + 1]!;
    const s01 = arr[(iz + 1) * latNx + ix]!, s11 = arr[(iz + 1) * latNx + ix + 1]!;
    return (s00 * (1 - tx) + s10 * tx) * (1 - tz) + (s01 * (1 - tx) + s11 * tx) * tz;
  };
  const trailBox = trailBounds(index); // exact trail distance only pays inside it
  const modScore = (sc: number, x: number, z: number): number => o.scoreMod ? sc * o.scoreMod(sc, x, z) : sc;
  const out: number[] = [];
  const nx = Math.ceil((maxX - minX) / step), nz = Math.ceil((maxZ - minZ) / step);
  for (let jz = 0; jz <= nz; jz++) for (let jx = 0; jx <= nx; jx++) {
    const ix = jx + ox, iz = jz + oz; // global lattice index: every hash reads it
    // Cheap prefilter first, cheapest first (PT.8c2: over the full DEM extent
    // most candidates die on the keep hash alone - that check needs only the
    // CELL centre distance for farThin, so the jitter hashes run only for
    // survivors. Every predicate is the same as the exact path, only the
    // order changed: score <= 1 and patchMod <= 1 make the lattice checks
    // necessary conditions for survival).
    const salt = o.latticeSalt ?? 0;
    const keepHash = hash3(ix + salt, iz, 3);
    const effKeep = o.keepMax;
    // PT.10e straggler floor: every prefilter is a necessary condition for the
    // FINAL test max(score x patch x keepMax, floor), so each one uses the max.
    const floor = o.keepFloor ?? 0;
    if (keepHash >= Math.max(effKeep, floor)) continue;
    const jit = o.jitter ?? 0.9;
    const x = minX + (jx + jit * (hash3(ix + salt, iz, 1) - 0.5)) * step;
    const z = minZ + (jz + jit * (hash3(ix + salt, iz, 2) - 0.5)) * step;
    if (x > maxX || z > maxZ) continue;
    let rec: ReturnType<typeof fieldRecordAt> | null = null;
    let score = 0;
    if (latS && latSlope && latH) {
      if (bilinear(latH, x, z) < seaMin - 1) continue;
      if (bilinear(latSlope, x, z) >= steep) continue;
      score = o.wood ? o.wood.cover(x, z, bilinear(latH, x, z)) : modScore(bilinear(latS, x, z), x, z);
      if (o.floorInHabitat && score <= 0) continue;
      if (keepHash >= Math.max(score * effKeep, floor)) continue;
    }
    const patchMod = o.wood ? 1 : patchMask(o, x, z);
    if (keepHash >= Math.max(patchMod * effKeep, floor)) continue;
    if (latS && latSlope && latH) {
      if (keepHash >= Math.max(score * patchMod * effKeep, floor)) continue;
    } else {
      rec = fieldRecordAt(height, fields, index, x, z);
      if (rec.slopeDeg >= steep) continue;
      const sc = modScore(habitatScore(rec, o.layer, o.frame), x, z);
      if (o.floorInHabitat && sc <= 0) continue;
      if (keepHash >= Math.max(sc * patchMod * effKeep, floor)) continue;
    }
    const y = height.heightAt(x, z);
    if (y < seaMin) continue;
    // small plants leave open sand alone (trees have their own cover rule)
    if (!o.wood && height.clearAt && hash3(ix + salt, iz, 41) < height.clearAt(x, z)) continue;
    if (!o.wood && hash3(ix + salt, iz, 43) >= landShare(height, o.layer.land, x, z)) continue;
    // GROUND-V2: both the height rule above and the horizontal beach circle must
    // pass, so neither an oak nor a PT bush/flower stands on the widened sand.
    if (o.shoreProbe && isBeachAt(x, z, (a, b) => height.heightAt(a, b), o.shoreProbe)) continue;
    // Hard cores, exact per survivor (trail distance only inside its bbox + margin).
    if (o.trailCoreM > 0 && index.trail) {
      const dTrail = rec ? rec.trailDistM
        : (trailBox && x >= trailBox[0] && z >= trailBox[1] && x <= trailBox[2] && z <= trailBox[3]
          ? trailDistanceM(index.trail, x, z) : Infinity);
      if (dTrail < o.trailCoreM) continue;
    }
    if (o.rockCoreM > 0 && index.rock) {
      const dRock = rec ? rec.rockDistM : index.rock.distanceM(x, z);
      if (dRock < o.rockCoreM) continue;
    }
    const age = Math.min(1, Math.max(0, ctx.age(x, z)));
    const sizeF = (0.72 + 0.5 * age) * (0.85 + 0.3 * hash3(ix + salt, iz, 11));
    out.push(x, y, z, hash3(ix + salt, iz, 21) * Math.PI * 2, sizeF,
      o.wood ? o.wood.species(x, z, y, ix, iz) : 0);
  }
  return Float32Array.from(out);
}

