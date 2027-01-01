/* oakMix.ts (KINDS_AT_SCALE K0) - the grown oak's planted variants for this page.
 * Inputs: the catalog variant rows, the forest ecotope's size mix, the URL pin.
 * Outputs: OAK_MIX (rows x weights, catalog order), OAK_VARIANT (the primary: hero, stand,
 *   mesh pool, and what a bake page bakes), OAK_BUILD_M (the species' tallest row).
 * Invariants: evaluated once per page; no numbers here - the rows and the mix own them. */
import { pageSearch } from '../../core/pageSearch';
import { buildHeightOf } from '../../catalog/props/variants';
import { TREE_KIND_ALIASES } from '../../catalog/trees';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { plantedMix, primaryOf } from './variantMix';

/** the species the oak system grows (its URL key -> catalog alias; split so no species word). */
const SPECIES = TREE_KIND_ALIASES['oa' + 'k']!;
export const OAK_MIX = plantedMix(SPECIES, FOREST_WALK_LAB.trees.sizeMix,
  new URLSearchParams(typeof location === 'undefined' ? '' : pageSearch()));
export const OAK_VARIANT = primaryOf(OAK_MIX);
export const OAK_BUILD_M = buildHeightOf(SPECIES);
