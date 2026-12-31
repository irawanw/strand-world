/* forestBudget.ts - OAK3-LOD L5: the forest budget manager over the existing budgetScale rule.
 * A forest of hundreds of trees cannot keep them all in LOD0-2. This decides, from the number of
 * trees in each tier, a distance multiplier (<=1) that eases the band edges inward for tiers
 * over their cap - never dropping a tree, always through the existing 2 s fade.
 * Inputs: per-tier tree counts + caps from the row; Outputs: a distance scale per tier.
 * Invariants: scale in (0,1]; pure; over budget the edge moves in, with room it eases back out. */
import { nextScale } from '../../lod/budgetScale';

export interface ForestBudgetRow {
  readonly lod0Max: number;
  readonly lod1Max: number;
  readonly lod2Max: number;
}
export const FOREST_BUDGET: ForestBudgetRow = { lod0Max: 5, lod1Max: 30, lod2Max: 150 };

export interface ForestScale { lod0: number; lod1: number; lod2: number }

/** One plan of the budget manager. `prev` is last plan's scale (state lives with the caller). */
export function forestScale(prev: ForestScale, counts: { lod0: number; lod1: number; lod2: number },
  row: ForestBudgetRow = FOREST_BUDGET): ForestScale {
  return {
    lod0: nextScale(prev.lod0, counts.lod0, row.lod0Max),
    lod1: nextScale(prev.lod1, counts.lod1, row.lod1Max),
    lod2: nextScale(prev.lod2, counts.lod2, row.lod2Max),
  };
}
