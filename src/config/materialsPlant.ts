/* materialsPlant.ts - the rule rows the PLANTS read.
 *
 * Purpose: the 12-30 ground pass (user: "not full green ... where it has enough
 * water it can be full green, elsewhere dirt, small rock") changed what the GROUND
 * is: dirt answers dryness instead of concavity, and the sward has a dry floor
 * (config/materials.ts dirt + grass_ground rows). Bushes, trees, palms, flowers
 * and moss choose their ground from the placement splat too, and the user did not
 * ask for them to move. So they read this table: the live table with the rows the
 * ground pass changed put back as they were, scored on the vegetation wetness
 * (world/materials/placementSplat.ts plantWeights). Grass cover, rocks and the
 * terrain paint keep the live table.
 *
 * Outputs: `MATERIALS_PLANT_LIVE_V1`, same layer order and length as
 * MATERIALS_LIVE_V1 (only `rule` differs), so a layer index means the same row.
 *
 * How to change safely: a rule change the plants SHOULD follow goes in
 * config/materials.ts and is deleted from `PLANT_RULES` here; one they should not
 * follow keeps its old values here. */
import { MATERIALS_LIVE_V1 } from './materials';
import type { MatId, MatRule, MaterialDef } from './materialsTypes';

/** The pre-12-30 values of the rows the ground pass changed. */
const PLANT_RULES: Partial<Record<MatId, Partial<MatRule>>> = {
  grass_ground: { moisture: [0, 1], soft: { slopeDeg: 14 } },
  dirt: { moisture: [0, 0.6], curvature: [-1, -0.35], soft: { moisture: 0.25, curvature: 0.3, slopeDeg: 5 } },
};

export const MATERIALS_PLANT_LIVE_V1: readonly MaterialDef[] = MATERIALS_LIVE_V1.map((d) => {
  const r = PLANT_RULES[d.id];
  return r ? { ...d, rule: { ...d.rule, ...r } } : d;
});
