/* ptRecipe.ts - STRAND config -> ProcThreeTree (threejs-tree-gen) recipe.
 * Purpose: the one place that turns (worldSeed, variant, species, height) into the
 * plain recipe object the pt worker hands to createTree(rules(...)). Pure data, no
 * three.js, so the seed choice is testable in Node.
 * Inputs: worldSeed + variant (determinism), a TreeGen species preset name, heightM.
 * Outputs: PtRecipe { species, seed, heightM, detail, variant }.
 * Invariants: the same (worldSeed, variant) always yields the same seed (core/rng,
 * purpose 'pt'); detail defaults to 'balanced' (216K tris at any height - the
 * topology, not the metres, sets the count).
 * How to change safely: add species rows here; builders must not invent seeds. */
import { hashString, rand } from '../../core/rng';
import { PT_OAK_LEAF } from '../../config/ptOak';
import type { PlumeForm } from './plumeGrass';
import type { PtOakForm } from '../../config/ptOakVariants';

export type PtDetail = 'balanced' | 'closeup';

export interface PtRecipe {
  readonly species: string;
  readonly seed: number;
  readonly heightM: number;
  readonly detail: PtDetail;
  readonly variant: number;
  /** PT.8i arm c: fraction of L1 leaf cards kept (survivors sqrt-scaled). */
  readonly l1LeafKeep?: number;
  /** PT.10d: build ONLY the lowest LOD (small ground plants are never seen at
   * L0 detail; the near pool and the impostor bake both want the last level).
   * ptBuild expands the reply to [low, low, low] so the bake's slot indexing
   * (lods[0] source, lods[2] aux) keeps working. */
  readonly lowestLod?: boolean;
  /** user 12-17: L2 draws L1's leaf set on L2's wood (woody ground plants -
   * TreeGen's L2 thinning grew 1-in-5 leaves ~2.3x into another plant). */
  readonly l2LeafFromL1?: boolean;
  /** L2 = TreeGen's own thinned leaves on a three-sided twig skeleton: a third of the usual L2, for bush carpets
   * that must stay real meshes far out. Its tiers dither into each other (groundTrees.ts fadesTiers). */
  readonly lightL2?: boolean;
  /** user 12-18: TreeGen leaf overrides passed into rules() (validated there):
   * leafSize (m), leafSpacing (0.55-1.8, lower = more leaves), density (0-1.8). */
  readonly leaf?: { leafSize?: number; leafSpacing?: number; density?: number };
  /** PT.8i: fraction of L2 leaf cards kept (survivors sqrt-scaled, like l1LeafKeep). */
  readonly l2LeafKeep?: number;
  /** user 12-29: TreeGen form overrides of one oak variant (config/ptOakVariants.ts). */
  readonly form?: PtOakForm;
  /** grown by plumeGrass.ts, not by TreeGen */
  readonly plume?: PlumeForm;
  /** user 12-29: skip the bark/leaf maps (a later variant reuses variant 0's, ptBuild mapsFrom). */
  readonly noMaps?: boolean;
}

/** The ground-cover recipe (groundSystem and the flower lab share it): card kinds
 * (flowers/ferns/grasses) grow at 'closeup' (treegenCheap real L0/L1); woody
 * kinds at 'balanced' with L2 wearing L1's leaves. `card` = TreeGen isCard(preset). */
export function groundRecipe(worldSeed: number, preset: string, heightM: number, card: boolean, tree = false): PtRecipe {
  return card
    ? ptRecipe(worldSeed, 0, preset, heightM, 'closeup', false)
    : { ...ptRecipe(worldSeed, 0, preset, heightM, 'balanced', false), ...(tree ? {} : { l2LeafFromL1: true }) };
}

/** Deterministic recipe seed from (worldSeed, variant) via the shared core/rng. */
export function ptRecipe(worldSeed: number, variant: number, species: string,
  heightM: number, detail: PtDetail = 'balanced', lowestLod = false): PtRecipe {
  const seed = Math.floor(rand(hashString('pt'), worldSeed, variant) * 0x7fffffff);
  return { species, seed, heightM, detail, variant, ...(lowestLod ? { lowestLod: true } : {}) };
}

/** The live PT oak's recipe (plantPtStand and the flower lab share it, user 12-18):
 *  config/ptOak.ts leaves (leafScale x preset size, ~2x count) with L1/L2 thinned back.
 *  old = the preset leaves and the old L1 keep; leafScale/l1Keep override the config. */
export function ptOakRecipe(worldSeed: number, preset: string, heightM: number,
  o: { old?: boolean; leafScale?: number | undefined; l1Keep?: number | undefined;
    variant?: number; form?: PtOakForm } = {}): PtRecipe {
  const L = PT_OAK_LEAF;
  return {
    ...ptRecipe(worldSeed, o.variant ?? 0, preset, heightM),
    ...(o.form && Object.keys(o.form).length > 0 ? { form: o.form } : {}),
    l1LeafKeep: o.l1Keep ?? (o.old ? L.oldL1Keep : L.l1Keep),
    ...(o.old ? {} : {
      l2LeafKeep: L.l2Keep,
      leaf: { leafSize: L.presetLeafSize * (o.leafScale ?? L.leafScale), leafSpacing: L.leafSpacing, density: L.density }
    })
  };
}
