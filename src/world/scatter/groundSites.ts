/* groundSites.ts - PT.10b: habitat ground-plant sites (pure data).
 * Purpose: the oak site rule, generalised to any ground species - the same
 * jittered candidate lattice, habitat-score survival, patch modulation and
 * trail/rock/shore hard rules (world/scatter/oakSites.ts owns that math), plus
 * three per-species knobs: a PURPOSE salt (two species on the same lattice never
 * share jitter/keep/size hashes), a JITTER amplitude, and an optional score
 * reshape (hazel's woodland-edge band).
 * PT.10g: GROUPED plants. The surviving lattice site is a GROUP CENTRE, not a
 * plant: expandClumps scatters clumpPlants members around it with a Gaussian of
 * width clumpSigmaM (Box-Muller from cell hashes), re-applying the hard rules
 * per member. With the hard patch mask (patchFloor 0) real meadows come out -
 * dense drifts with plain grass between, not an even sprinkle of singles.
 * Inputs: a HeightField probe, the splat FieldProbe, a FieldRecordIndex and
 * GroundSitesOpts. Outputs: stride-6 records (x, y, z, yaw, scale, variant) -
 * the layout fieldForestSetup / mountFieldImpostor consume unchanged.
 * Invariants: deterministic (same seed+inputs = same bytes); no site below
 * seaLevel+shoreSetbackM; no site at slope >= 38 deg; no site inside the trail
 * core or the rock crown radius (delegated, and re-checked per clump member).
 * Salt 0 + jitter 0.9 + no scoreMod and no clump opts is bit-identical to
 * oakSites.
 * How to change safely: extend GroundSitesOpts only with knobs oakSites already
 * has (they are inherited, never restated); per-species numbers live in
 * config/habitat/compositions/groundCover.ts. */
import type { HeightField } from '../height/height';
import type { FieldProbe } from '../materials/splat';
import { fieldRecordAt, type FieldRecordIndex } from '../habitat/fieldRecord';
import { landShare, oakSites, STEEP_DEG, type OakSitesOpts } from './oakSites';
import { hashString } from '../../core/rng';
import { hash3 } from '../noise/hashNoise';

/** oakSites' knobs minus the ones this layer owns, plus the species stream. */
export interface GroundSitesOpts extends Omit<OakSitesOpts, 'stepM' | 'latticeSalt' | 'jitter' | 'scoreMod' | 'patchFloor' | 'patchCut'> {
  /** candidate lattice step, metres (oakSites' stepM); PT.10g: the GROUP spacing */
  readonly spacingM: number;
  /** species stream name ('tussock' / 'heath' / 'hazel'): salted into the hashes */
  readonly purpose: string;
  /** jitter amplitude as a fraction of the spacing (0.9 = the oak value) */
  readonly jitter: number;
  /** reshapes the habitat score per candidate (hazel edge band); absent = as-is */
  readonly scoreMod?: (score: number, x: number, z: number) => number;
  /** PT.10g: members per surviving group centre [min, max]; absent = singles */
  readonly clumpPlants?: readonly [number, number];
  /** PT.10g: Gaussian sigma of the member scatter, metres (0 = singles) */
  readonly clumpSigmaM?: number;
  /** PT.10g: hard patch mask (ground species pass patchFloor 0; see oakSites) */
  readonly patchFloor?: number;
  readonly patchCut?: number;
  /** drop a plant closer than this to one already kept, metres (absent = no rule) */
  readonly minGapM?: number;
}

/** Lattice salt for a species stream: large enough that two purposes never
 * coincide on the lattice, small enough to stay an exact int32 index. */
export function purposeSalt(purpose: string): number {
  return hashString(`ground:${purpose}`) % 100003;
}

/** Group spread multiplier range on clumpSigmaM, per group [min, max]. */
export const CLUMP_SPREAD: readonly [number, number] = [0.6, 1.7];
/** Share of group members drawn on the wider outlier Gaussian. */
export const CLUMP_OUTLIER_SHARE = 0.3;
/** Outlier Gaussian width as a multiple of the group sigma. */
export const CLUMP_OUTLIER_SIGMA = 2.6;

/** Hard rules re-applied to every clump member (the oakSites checks). */
export interface ClumpRules {
  readonly seaMinM: number;
  readonly trailCoreM: number;
  readonly rockCoreM: number;
  readonly steepDeg?: number;
  readonly land?: OakSitesOpts['layer']['land'];
}

/**
 * PT.10g: expand group centres into members. Each centre grows k plants (k from
 * the layer's [n0, n1] by a centre hash) scattered by a Box-Muller Gaussian of
 * width sigmaM - deterministic, no Math.random. Every member re-passes the hard
 * rules via fieldRecordAt: above seaMinM, slope < 38 deg, outside the trail and
 * rock cores (the same numbers oakSites enforces on centres). Member scale
 * jitters +-20 % around the centre's.
 */
export function expandClumps(height: Pick<HeightField, 'heightAt' | 'clearAt' | 'treesAt'>, fields: FieldProbe,
  index: FieldRecordIndex, rec: Float32Array, salt: number,
  n: readonly [number, number], sigmaM: number, rules: ClumpRules): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < rec.length; i += 6) {
    const cx = rec[i]!, cz = rec[i + 2]!, id = Math.round(cx * 7.31 + cz * 13.7) + salt;
    const k = n[0] + Math.floor(hash3(id, 0, 31) * (n[1] - n[0] + 1));
    // per-group spread: some groups tight, some loose (one sigma for every group
    // read as stamped blobs)
    const sig = sigmaM * (CLUMP_SPREAD[0] + (CLUMP_SPREAD[1] - CLUMP_SPREAD[0]) * hash3(id, 0, 36));
    for (let j = 0; j < k; j++) {
      // Box-Muller from core hashes (deterministic, no Math.random); a share of
      // members are outliers on a wider Gaussian, so the group frays into the
      // grass instead of ending at a hard disc
      const u1 = Math.max(1e-6, hash3(id, j, 32)), u2 = hash3(id, j, 33);
      const wide = hash3(id, j, 37) < CLUMP_OUTLIER_SHARE ? CLUMP_OUTLIER_SIGMA : 1;
      const r = sig * wide * Math.sqrt(-2 * Math.log(u1)), a = 2 * Math.PI * u2;
      const x = cx + r * Math.cos(a), z = cz + r * Math.sin(a);
      const y = height.heightAt(x, z);
      if (y < rules.seaMinM || (height.clearAt?.(x, z) ?? 0) > 0.4 || landShare(height, rules.land, x, z) < 0.3) continue;
      const fr = fieldRecordAt(height, fields, index, x, z);
      if (fr.slopeDeg >= (rules.steepDeg ?? STEEP_DEG)) continue;
      if (rules.trailCoreM > 0 && index.trail && fr.trailDistM < rules.trailCoreM) continue;
      if (rules.rockCoreM > 0 && index.rock && fr.rockDistM < rules.rockCoreM) continue;
      out.push(x, y, z, hash3(id, j, 34) * 6.2832, rec[i + 4]! * (0.8 + 0.4 * hash3(id, j, 35)), 0);
    }
  }
  return new Float32Array(out);
}

/** Records with no two plants closer than gapM; the earlier record wins (deterministic). */
export function thinByGap(rec: Float32Array, gapM: number): Float32Array {
  const cell = (v: number): number => Math.floor(v / gapM);
  const grid = new Map<string, number>(); // a cell of side gapM holds at most a few kept plants
  const out: number[] = [];
  const blocked = (x: number, z: number): boolean => {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (let s = 0; ; s++) {
      const o = grid.get(`${cell(x) + dx}:${cell(z) + dz}:${s}`);
      if (o === undefined) break;
      if ((out[o]! - x) ** 2 + (out[o + 2]! - z) ** 2 < gapM * gapM) return true;
    }
    return false;
  };
  for (let i = 0; i < rec.length; i += 6) {
    const x = rec[i]!, z = rec[i + 2]!;
    if (blocked(x, z)) continue;
    let s = 0;
    while (grid.has(`${cell(x)}:${cell(z)}:${s}`)) s++;
    grid.set(`${cell(x)}:${cell(z)}:${s}`, out.length);
    for (let k = 0; k < 6; k++) out.push(rec[i + k]!);
  }
  return new Float32Array(out);
}

/** Habitat ground-plant sites as stride-6 records (see the header). */
export function groundSites(height: Pick<HeightField, 'heightAt' | 'clearAt' | 'treesAt'>,
  fields: FieldProbe, index: FieldRecordIndex, o: GroundSitesOpts): Float32Array {
  // Every inherited field is named exactly as oakSites names it.
  const { spacingM, purpose, jitter, scoreMod, clumpPlants, clumpSigmaM, minGapM, ...rest } = o;
  const centres = oakSites(height, fields, index, {
    ...rest, stepM: spacingM, latticeSalt: purposeSalt(purpose), patchSalt: purposeSalt(purpose), jitter,
    ...(scoreMod ? { scoreMod } : {})
  });
  // PT.10g: singles by default; grouped only when the row says so.
  const thin = (r: Float32Array): Float32Array => minGapM ? thinByGap(r, minGapM) : r;
  if (!clumpPlants || !clumpSigmaM || clumpSigmaM <= 0) return thin(centres);
  return thin(expandClumps(height, fields, index, centres, purposeSalt(purpose), clumpPlants, clumpSigmaM, {
    seaMinM: o.seaLevelM + o.shoreSetbackM, trailCoreM: o.trailCoreM, rockCoreM: o.rockCoreM, steepDeg: o.layer.steepDeg ?? STEEP_DEG, land: o.layer.land
  }));
}
