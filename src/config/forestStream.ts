/* config/forestStream.ts - how much forest stands around the player (veg/pt/forestStream.ts).
 * Purpose: reach, room and pace of the squares of trees. Outputs: FOREST_STREAM_V1.
 * Invariants: distances live in lod/worldReach.ts.
 * How to change safely: 1000 trees cost about 90 KB on the page and 28 KB on the graphics card. */
import { WORLD_REACH } from '../lod/worldReach';

export const FOREST_STREAM_V1 = {
  /** trees stand this far around the player, metres; never less than minReachM when the arrays are full */
  reachM: WORLD_REACH.forest,
  minReachM: WORLD_REACH.forestLeast,
  /** a square is let go this much past reach */
  slackM: WORLD_REACH.forestSlack,
  /** room, trees */
  trees: 900_000,
  bootWorkers: 6,
  /** workers kept after the start */
  walkWorkers: 1,
  /** look for missing squares after this many metres; seconds between two steps of a growing square */
  planMoveM: 64,
  growStepS: 0.3,
  /** foot radius of a size-1 tree, metres (woodBaseRadius of the oak's far wood at 12 m) */
  seatRadiusM: 0.55
} as const;
