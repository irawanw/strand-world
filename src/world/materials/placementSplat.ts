/* placementSplat.ts - the splat weights GROWTH reads, never the look's table.
 * Purpose: RL3.1b (planner review RL3.1, `bench/review/rl31/c1_before_after.jpg`).
 * R3 CP3.1 added three REAL-only material rows (`meadow_thatch`, `forest_litter`,
 * `scree`). They exist so the ground can be DRAWN with a thatch/litter/scree scan in
 * real mode. They must not change what grows there - but they did, twice over:
 *  1. every placement table is keyed by a LIVE `MatId` (`VEGETATION_LAYERS`, each
 *     kind's `densityByLayer`, the moss homes), so where a new row won, the weight
 *     fell out of the lookup and trees, the boulder, palms and bushes stopped growing
 *     (the RL3.1 plate: 13.2 % of c1 moved and the pine, the boulder and the palms
 *     were gone). `roleOf` (world/materials/realRows.ts) fixes that lookup.
 *  2. the three rows are also new COMPETITORS: `meadow_thatch`'s preference 1.15
 *     beats `dirt` on the dry steppe, so trees moved onto ground that grew almost
 *     nothing (real c1: 1176 -> 1402 trees), and `scree` at 1.25 beats `rock` on the
 *     flanks, so the boulder census thinned (456 -> 323 rocks). A role cannot fix a
 *     WEIGHT, so growth scores the eight LIVE rows in both modes.
 * Inputs: a `SplatQuery` and the `SplatConfig` the caller already resolved (the worn
 *   path's `scoreAdd` still applies - a trail must still stop trees in both modes).
 * Outputs: `SplatLayer[]` with the same layer indices the look uses, because
 *   `MATERIALS_LIVE_V1` is a PREFIX of `MATERIALS_V1`.
 * Invariants:
 *  - live mode: `MATERIALS_LIVE_V1` IS the whole table, so this returns exactly what
 *    `splatWeights` returned before CP3.1 - the live world cannot move;
 *  - real mode: the census equals the RL2.11g plates (c1 real: blades 335 488,
 *    forbPlants 1 900, rocks 456, bushes 886, trees 1 176, palms 638);
 *  - the LOOK keeps all eleven rows: the baked splat (`splatInto`) and the shader
 *    rule table never call this.
 * How to change safely: every placement/density read goes through here (scatter
 * flora, grassPatch, nearTile, forbCells). Making a REAL row gate growth is a design
 * decision for the planner, not a call-site edit. */

import { MATERIALS_LIVE_V1 } from '../../config/materials';
import { MATERIALS_PLANT_LIVE_V1 } from '../../config/materialsPlant';
import type { SplatConfig } from '../../config/splatTypes';
import { splatWeights, type SplatLayer, type SplatQuery } from './splat';

/** The top-`topK` layers by score over the LIVE table, normalised to 1.
 * A thin wrapper on purpose: one place to point at when someone asks why the trees
 * do not follow the thatch. */
export function placementWeights(
  q: SplatQuery,
  cfg?: SplatConfig,
): SplatLayer[] {
  return splatWeights(q, cfg, MATERIALS_LIVE_V1);
}

/** The query as the PLANTS see it: `moisture` replaced by the vegetation wetness
 * (`vegMoisture`, materials/fields.ts vegMoistureAt), the field they were placed
 * on before the 12-30 ground pass added the drainage lines and dry patches.
 * Returns `q` itself when it carries no vegetation wetness. */
export function vegetationView<Q extends SplatQuery>(q: Q): Q {
  return q.vegMoisture === undefined || q.vegMoisture === q.moisture ? q : { ...q, moisture: q.vegMoisture };
}

/** The placement splat for PLANTS (bushes, trees, palms, flowers, moss): the
 * plant rule table (config/materialsPlant.ts) on the vegetation wetness, so the
 * ground pass repaints the ground (dirt, scree, grass cover, rocks keep
 * `placementWeights`) and never moves a plant. */
export function plantWeights(q: SplatQuery, cfg?: SplatConfig): SplatLayer[] {
  return splatWeights(vegetationView(q), cfg, MATERIALS_PLANT_LIVE_V1);
}
