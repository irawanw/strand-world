/* materialBridge.ts - the material table the ground look table is encoded from.
 * R-F2 (planner 07:16): this file USED to swap the armed composition's
 * `trail.dirtTint` onto the dirt row. That row is SHARED - it paints every
 * drainage line on the map - so with the lab open every dirt texel in the whole
 * field, most of them buried under the sward, came out 2.9x orange: bright soil
 * blotches all over u2 and the u1 hillside that the live field does not have.
 * The tint now lives in the terrain shader (`trailDirtLook` x `uTrailDirtTint`)
 * and is weighted by the trail's own edge, so it can only ever reach ground the
 * path actually touches.
 * Outputs: `habitatMaterialTable()` - MATERIALS_V1 ITSELF, armed or not.
 * Invariants: MATERIALS_V1 is never mutated, never copied, never reordered.
 * How to change safely: a look term only the lab wants goes into a SHADER, gated
 * by a uniform the lab arms - never onto a row the shipped world shares, however
 * careful the swap looks: the row is encoded once and used everywhere. The unit
 * test pins that this returns the shipped object in both lab states. */
import { MATERIALS_V1, type MaterialDef } from '../materials';
import { habitatLabComposition } from '../habitatLab';
import { activeTrailComposition } from './trailMode';

/** What `encodeMaterialLook` is called with: the shipped table, in both states. */
export function habitatMaterialTable(): readonly MaterialDef[] {
  return MATERIALS_V1;
}

/** Whether the lab's trail is armed. Every habitat term in the ground and grass
 * programs compiles behind `HABITAT_TRAIL`/`HABITAT_CLUMP` for this, because a
 * BRANCH ALONE re-schedules the float math: the shipped program has to be the
 * program the live reference was shot with (planner 07:04, 07:16). */
export function habitatTrailArmed(): boolean {
  return activeTrailComposition(habitatLabComposition())?.trail !== undefined;
}

/** Whether the armed composition names its own clump SHAPE (the round tufts). */
export function habitatClumpArmed(): boolean {
  return habitatLabComposition()?.grass?.clumpRound !== undefined;
}
