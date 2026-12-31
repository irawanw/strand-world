/* variants.ts (KINDS_AT_SCALE K0) - the buildable VARIANTS of a grown tree kind, as data.
 *
 * Purpose: a variant is one buildable instance of a species - a size class (its height),
 *   a seed - plus the baked asset the game loads for it. Systems never carry a height, a
 *   build height or a pack id of their own; they read a row. Which variants a place plants,
 *   and in what share, is the ECOTOPE's choice (config/forestWalkLab.ts trees.sizeMix), not
 *   the kind's (docs/arch/KINDS_AT_SCALE.md section 2).
 * Rows: `species` is the TREE_KIND_ALIASES value the growth rows are keyed by; `size` is the
 *   OAK_SIZES class (config/trees/profile.ts owns the metres); `pack` is the baked far pack
 *   (public/packs/<kind>-<index>.*) - K1 moves it to a per-variant asset folder.
 * Invariants: ids and packs unique; one row per (species, size); a row whose pack is not
 *   baked yet is skipped by the planter (logged), never drawn as another size's atlas.
 * How to change safely: add a row, bake it (?bakepack=sotm&treeVariant=<id>), then give its
 *   size a weight in the ecotope. */
import { OAK_SIZES, type OakSize } from '../../config/trees/profile';

export interface VariantRow {
  id: string;
  species: 'broadleaf' | 'conifer';
  size: OakSize;
  heightM: number;
  seed: number;
  /** leaves per shoot (profile.leafDensity): the bake page grows a variant from every
   *  leaf, and 543k leaves (the 25 m oak at 1.0) crashed the page; 337k (18 m) builds. */
  leafDensity: number;
  pack: { kind: string; index: number };
}

const oak = (size: OakSize, index: number, leafDensity = 1): VariantRow => ({
  id: `sotm_broadleaf_${size}`, species: 'broadleaf', size, heightM: OAK_SIZES[size], seed: 1,
  leafDensity, pack: { kind: 'oak', index }
});

export const VARIANTS: readonly VariantRow[] = [
  oak('small', 6), oak('medium', 3), oak('big', 4), oak('veryBig', 5, 0.6)
];

export function variantsOf(species: string): VariantRow[] {
  return VARIANTS.filter((v) => v.species === species);
}

export function variantFor(species: string, size: OakSize): VariantRow | undefined {
  return VARIANTS.find((v) => v.species === species && v.size === size);
}

export function variantById(id: string): VariantRow | undefined {
  return VARIANTS.find((v) => v.id === id);
}

/** The species' tallest variant: the lab's one max build scales down from it. */
export function buildHeightOf(species: string): number {
  return Math.max(...variantsOf(species).map((v) => v.heightM));
}
