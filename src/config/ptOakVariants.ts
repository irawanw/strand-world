/* ptOakVariants.ts - the PT oak's crown/trunk form variants (user 12-29: "variant height..
 * crown form.. trunk branch.. just like real forest", "6-10 variant of tree with slight loading
 * time and slight vram increase").
 * Purpose: one row per oak variant; each grows from its own seed (ptRecipe variant index) with
 *   these TreeGen form overrides on top of the English Oak preset (spread 0.615, lift 0.52,
 *   start 0.235, branches 21, bend 0.75, forks 8, twist 0.77).
 * Inputs: none (?oakVar=<n> debug only: the first n rows; 1 = the single pre-variant oak).
 * Outputs: PT_OAK_VARIANTS_V1 rows and ptOakVariantCount().
 * Invariants: row 0 is the plain preset (the pre-variant oak exactly); every value stays inside
 *   TreeGen's limits (spread 0.08-0.8, lift/bend/twist 0-1, start 0.04-0.65, branches 5-56,
 *   forks 3-10) or rules() clamps it. `scale` is NOT grown: plantPtStand multiplies the site
 *   record's scale by it, so mesh and impostor resize together (one build height stays).
 * How to change safely: add/edit rows, then pair mesh|impostor (ptMeshM=0 vs 400) and re-measure
 *   boot time + fps; every row costs one grow, one impostor layer (~67 MB) and ~25 MB geometry. */
import { urlParam } from '../core/urlQuery';

export interface PtOakForm {
  readonly spread?: number;
  readonly lift?: number;
  readonly start?: number;
  readonly branches?: number;
  readonly bend?: number;
  readonly forks?: number;
  readonly twist?: number;
  /** Uniform size multiplier on the site scale (not a TreeGen knob; applied to the records). */
  readonly scale?: number;
}

export const PT_OAK_VARIANTS_V1: readonly PtOakForm[] = [
  {}, // 0: the preset oak
  { spread: 0.8, lift: 0.36, start: 0.14, branches: 24, scale: 0.88 }, // field oak: short, very wide, low limbs
  { spread: 0.42, lift: 0.7, start: 0.42, branches: 16, scale: 1.15 }, // forest-grown: tall, narrow, high clear bole
  { spread: 0.66, lift: 0.46, bend: 1, twist: 1, forks: 10, scale: 0.95 }, // crooked, gnarled limbs
  { spread: 0.6, lift: 0.55, start: 0.2, branches: 30, forks: 9 }, // dense, round, many limbs
  { spread: 0.76, lift: 0.42, start: 0.3, branches: 12, forks: 5, scale: 1.08 }, // sparse: few big limbs
  { spread: 0.5, lift: 0.6, start: 0.18, branches: 20, bend: 0.4, twist: 0.5, scale: 0.8 }, // young, compact
  { spread: 0.55, lift: 0.78, start: 0.32, forks: 6, scale: 1.12 } // upswept
];

/** Height (uniform) multiplier of variant v, applied to the site's scale (mesh and impostor). */
export function ptOakVariantScale(v: number): number {
  return PT_OAK_VARIANTS_V1[v]?.scale ?? 1;
}

/** Variants in use: all rows; ?oakVar=<n> (debug A/B) takes the first n. */
export function ptOakVariantCount(): number {
  const q = Number(urlParam('oakVar') ?? NaN);
  const n = PT_OAK_VARIANTS_V1.length;
  return Number.isFinite(q) && q >= 1 ? Math.min(n, Math.floor(q)) : n;
}

/** The variant a site grows, from its position (the mesh pool and the impostor field both call
 *  this on the same records, so a tree keeps its form across the mesh <-> impostor handover). */
export function ptOakVariantAt(x: number, z: number, n: number): number {
  if (n <= 1) return 0;
  let h = Math.imul(Math.round(x * 16) | 0, 0x9e3779b1) ^ Math.imul(Math.round(z * 16) | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae3d);
  h ^= h >>> 13;
  return (h >>> 0) % n;
}
