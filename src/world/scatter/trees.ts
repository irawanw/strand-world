/* trees.ts - the V1b grove rules (PLAN V1b): where trees grow, and which species.
 * Pure CPU, no three.js, like the rest of world/scatter.
 *
 * Purpose: the shrub/rock rules answer "does this kind grow here"; a tree needs a
 * second answer - WHICH species - because birch, pine and broadleaf each take a
 * different band of the same three fields the ground is painted from (altitude,
 * wetness, curvature). Both answers come from one `SplatQuery`, so a species
 * boundary is a line on the land the player can see, never a fourth noise field.
 *
 * Inputs: a `SplatQuery` (slope/height/curvature/moisture/forest at one point) and
 * SCATTER_V1 (`treelineM`, `treeSpecies`, the tree kind's own tuning).
 * Outputs: `treeSuitability` (the per-species shares + their sum, which is the
 * density multiplier), `pickTreeSpecies` (the model index the record stores) and
 * `createTreeScatter` (the CellScatter the renderer streams).
 *
 * Invariants:
 * - Species shares are GATES TIMES WEIGHT. `total` is 0 wherever no species
 *   qualifies (above the treeline, bone-dry ground, an exposed crest where only
 *   broadleaf would grow), so multiplying the base density by it makes the tree
 *   density exactly 0 there and `pickTreeSpecies` is never reached.
 * - The curvature gate is a RAMP, not a step: a hard `curvature > x` reject draws a
 *   visible iso-curvature contour, which is the same artifact the ground blend had
 *   before the near/far sharpening ramp.
 * - `pickTreeSpecies` consumes exactly TWO rng draws for every candidate, whatever
 *   the place says. The record sequence per candidate is the world (see
 *   scatter.ts's header); a place-dependent draw count would re-sculpt a grove when
 *   a species band moved.
 * - A variant is chosen by RENDEZVOUS hashing on its own id (SC1-S3d, below), and the
 *   id list is either present for every variant of a species or for none of them. The
 *   invented v1 shapes carry no id and keep `floor(roll * n)`: that arithmetic IS the
 *   shipped live look, and the live golden is its identity proof.
 * - The model index is `species * TREE_VARIANTS_PER_SPECIES + variant`, and the
 *   renderer builds exactly TREE_VARIANTS_PER_SPECIES meshes per species in
 *   TREE_SPECIES order. Changing either side alone re-names every tree.
 *
 * How to change safely: the bands live in config/scatter.ts `treeSpecies`; move a
 * band, re-run flora.test.ts (it pins the treeline, the dry-ground zero and the
 * species mix) and re-shoot `veg_grove` + `vista`. */
import { hashString, rand } from '../../core/rng';
import { smoothstep } from '../../core/math';
import { SCATTER_V1, type ScatterTuning } from '../../config/scatter';
import {
  TREE_SPECIES,
  type ScatterKindTuning,
  type TreeSpeciesTuning
} from '../../config/scatterKinds';
import type { SplatQuery } from '../materials/splat';
import { vegetationView } from '../materials/placementSplat';
import { densityRule } from './flora';
import {
  CellScatter,
  type DensityRule,
  type ModelSize,
  type ScatterProbe
} from './scatter';

/** Meshes generated per species (render/scatter/treeAssets.ts builds exactly this
 * many, in TREE_SPECIES order). The record's model index is
 * `species * this + variant`, so the mapping lives in the pure half and the
 * renderer follows it. */
export const TREE_VARIANTS_PER_SPECIES = 2;

/** The per-species variant counts, species-major. v1 is a flat 2, so the prefix sum
 * below is exactly `species * TREE_VARIANTS_PER_SPECIES` and the shipped model index
 * stays byte-identical. The ez-tree path (TE1, planner 07:25 decision 1) passes the
 * counts DERIVED from `config/ezTreeKinds` EZ_SLOTS, where one slot carries 3 or 6
 * shipped presets - so nothing in the pure half hardcodes a variant count. */
export function defaultVariantCounts(): number[] {
  return TREE_SPECIES.map(() => TREE_VARIANTS_PER_SPECIES);
}

/** One stable id per variant, species-major - the same shape as the counts, in the same
 * order as the meshes the renderer loaded. SC1-S3d: the variant pick hashes on these, so
 * they are the catalog row ids (or any string that travels WITH the kind), never numbers
 * derived from a position. */
export type VariantIds = readonly (readonly string[])[];

/** Rendezvous (highest-random-weight) hashing, Thaler & Ravishankar 1996: score every
 * candidate `k` with `-ln(u_k) / w_k` where `u_k = rand(bits, hashString(id))`, and take
 * the SMALLEST score. With equal weights that is simply the largest `u_k`, and it is the
 * property that matters here: adding a candidate can only TAKE a tree, never hand one to
 * a different existing kind, because the argmax over {a, b, c} is untouched until `d`
 * beats all three. Keyed by id, so a row that moves position moves no tree.
 *
 * `roll` is the ONE draw this candidate already had (see the invariant above); it is
 * turned into a 24-bit int so nearby rolls land in the same class rather than jittering.
 * `weights` is the HRW knob the brief names; every kind weighs 1 today. */
/**
 * `hashString` of an id, once. The ids are the catalog's and never change at runtime, so
 * hashing them per planted tree - the first version did, seven strings of about ten
 * characters for every broadleaf candidate - bought the pick a cost the FRAME LOOP paid
 * for, which the S3d fps pairs caught (-5 % before this existed). Byte-identical values,
 * so the world is the same world; the map only ever holds catalog ids, one entry each.
 */
const idHashes = new Map<string, number>();

function idHash(id: string): number {
  let h = idHashes.get(id);
  if (h === undefined) {
    h = hashString(id);
    idHashes.set(id, h);
  }
  return h;
}

export function rendezvousVariant(
  roll: number,
  ids: readonly string[],
  weights?: readonly number[]
): number {
  const bits = Math.floor(roll * 0x1000000) | 0;
  let best = 0;
  if (weights === undefined) {
    // Every kind weighs 1, and -ln(u) is monotone, so the smallest score IS the largest
    // u: the same winner, candidate for candidate, without a log and a divide per kind.
    // The main thread runs this pick synchronously while the placement worker streams,
    // so the per-candidate arithmetic is frame-loop money (S3d fps pairs).
    let bestU = -1;
    for (let i = 0; i < ids.length; i++) {
      const u = rand(bits, idHash(ids[i]!));
      if (u > bestU) {
        bestU = u;
        best = i;
      }
    }
    return best;
  }
  let bestScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ids.length; i++) {
    const u = Math.max(rand(bits, idHash(ids[i]!)), 1e-9);
    const score = -Math.log(u) / (weights[i] ?? 1);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** The model index a species' variants start at: the prefix sum of the counts. */
export function variantBase(counts: readonly number[], species: number): number {
  let base = 0;
  for (let i = 0; i < species; i++) base += counts[i] ?? TREE_VARIANTS_PER_SPECIES;
  return base;
}

/** How much of the tree density one place gets, and from which species. */
export interface TreeSuitability {
  /** Σ shares, clamped by the caller to <= 1 when it multiplies a density. */
  total: number;
  /** One share per entry of TREE_SPECIES (same order, same length). */
  shares: number[];
}

/** One species' share at a place: below its own treeline, inside its wetness band,
 * on ground sheltered enough for it - times its weight where several species
 * qualify. Zero means "this species does not grow here", which is also how the
 * treeline and the dry-ground floor reach the density. */
function speciesShare(q: SplatQuery, t: TreeSpeciesTuning, treelineM: number): number {
  const line = treelineM + t.altOffsetM;
  // Full share `altRampM` under the line, zero at it: a treeline is a band of
  // scattered trunks, which is what it looks like from 300 m.
  const alt = 1 - smoothstep(line - t.altRampM, line, q.heightM);
  if (alt <= 0) return 0;
  const wet = smoothstep(t.moistureLo, t.moistureHi, q.moisture);
  // Shelter, ramped +-0.1 of curvature (see the invariants).
  const shelter = 1 - smoothstep(t.curvatureMax - 0.1, t.curvatureMax + 0.1, q.curvature);
  return alt * wet * shelter * t.weight;
}

export function treeSuitability(
  q: SplatQuery,
  tuning: ScatterTuning = SCATTER_V1
): TreeSuitability {
  const shares: number[] = [];
  let total = 0;
  const qv = vegetationView(q); // the plants' wetness, see placementSplat.ts
  for (const sp of TREE_SPECIES) {
    const s = speciesShare(qv, tuning.treeSpecies[sp], tuning.treelineM);
    shares.push(s);
    total += s;
  }
  return { total, shares };
}

/** The model index for one planted tree: the species weighted by its share, then a
 * variant inside it. TWO rng draws, always, even when nothing qualifies: the record
 * sequence per candidate IS the world, and a reject that skipped its draws would
 * re-roll every tree that came after it in the cell. -1 when nothing qualifies. */
export function pickTreeSpecies(
  q: SplatQuery,
  rng: () => number,
  tuning: ScatterTuning = SCATTER_V1,
  variantCounts: readonly number[] = defaultVariantCounts(),
  variantIds?: VariantIds
): number {
  const { total, shares } = treeSuitability(q, tuning);
  const pick = rng() * Math.max(total, 1e-9);
  const roll = rng();
  if (total <= 0) return -1;
  let species = TREE_SPECIES.length - 1;
  let acc = 0;
  for (let i = 0; i < shares.length; i++) {
    acc += shares[i]!;
    if (pick < acc) {
      species = i;
      break;
    }
  }
  const n = variantCounts[species] ?? TREE_VARIANTS_PER_SPECIES;
  const ids = variantIds?.[species];
  // Both branches consume the same two draws, so the record sequence per candidate is
  // the same world either way. No ids means the invented v1 shapes: frozen arithmetic.
  const variant = ids && ids.length === n
    ? rendezvousVariant(roll, ids)
    : Math.min(n - 1, Math.floor(roll * n));
  return variantBase(variantCounts, species) + variant;
}

/** The trees: the shrub gates (green layers, gentle ground, the wetness floor)
 * times the species total, with the species chosen from the same query.
 *
 * `variantCount` must be TREE_SPECIES.length * TREE_VARIANTS_PER_SPECIES; the
 * sizes are the generated meshes' bounding boxes in TREE_SPECIES order. */
export function createTreeScatter(
  seed: number,
  variantCount: number,
  variantSizes: readonly ModelSize[],
  probe: ScatterProbe,
  cfg: ScatterKindTuning = SCATTER_V1.tree,
  tuning: ScatterTuning = SCATTER_V1,
  variantCounts: readonly number[] = defaultVariantCounts(),
  variantIds?: VariantIds
): CellScatter {
  // A count that disagrees with the loaded meshes would silently remap every tree
  // in the world, so it is fatal, not a shrug (the renderer derives both from ONE
  // variant list - render/scatter/treeSystem.ts checkTreeVariants).
  const sum = variantCounts.reduce((a, b) => a + b, 0);
  if (sum !== variantCount || variantCounts.length !== TREE_SPECIES.length)
    throw new Error(`tree scatter: counts [${variantCounts}] sum ${sum}, variantCount ${variantCount}`);
  const base = densityRule(cfg);
  const density: DensityRule = (x, z, q) => {
    const { total } = treeSuitability(q, tuning);
    if (total <= 0) return 0;
    return base(x, z, q) * Math.min(1, total);
  };
  return new CellScatter(seed, variantCount, variantSizes, probe, cfg, {
    stream: 'scatter.tree',
    // Its own grove field: a grove boundary must not move because a shrub clump
    // changed wavelength.
    clusterKey: 'scatter.tree.grove',
    density,
    modelPick: (x, z, q, rng) => pickTreeSpecies(q, rng, tuning, variantCounts, variantIds)
  });
}
