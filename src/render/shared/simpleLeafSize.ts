/* simpleLeafSize.ts - leaf size of the SIMPLE stand levels (L2, L3: the mesh the impostor replaces).
 * Purpose: far leaves of a few px read as scattered dots ("ants") on the mesh and in the impostor
 *   baked from it. Growing each leaf by g keeps 1 leaf in g^2 (the stand's own sqrt(stride) rule),
 *   so crown leaf area - its see-through density - is unchanged and the level gets cheaper.
 * Inputs: FOREST_WALK_LAB.quality.simpleLeafGrow; `?simpleLeaf=<g>` is the same-build A/B arm.
 * Output: the stride multiplier for a level (1 for L0/L1). */
import { pageSearch } from '../../core/pageSearch';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';

/** First level that counts as simple (L2). */
const FIRST_SIMPLE = 2;

export function simpleLeafGrow(): number {
  const arm = typeof location === 'undefined' ? NaN : Number(new URLSearchParams(pageSearch()).get('simpleLeaf'));
  return arm > 0 ? arm : FOREST_WALK_LAB.quality.simpleLeafGrow;
}

export function simpleStrideMul(level: number): number {
  return level >= FIRST_SIMPLE ? Math.round(simpleLeafGrow() ** 2) : 1;
}
