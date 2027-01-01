/* worldReach.ts - how far around the player the world exists, metres.
 * Purpose: the distances every streamed layer agrees on. Inputs: none. Outputs: WORLD_REACH.
 * Invariants: forest + forestSlack under 8192, half of the repeating tree-cover map (config/rockSkin.ts).
 * How to change safely: ground must reach the camera's far plane, or the horizon shows a rim. */
export const WORLD_REACH = {
  /** 32 km of coarse height data either way, less the 5 km the player may walk before it moves (groundWindow.ts) */
  ground: 26_500,
  /** trees; never fewer than forestLeast when their arrays are full; a square goes this much past reach */
  forest: 7000,
  forestLeast: 3000,
  forestSlack: 1024,
  /** rocks are drawn well inside this */
  rocks: 1000
} as const;

/** Metres between which a viewing terrace dissolves (render/scatter/stairsSystem.ts). */
export const TERRACE_M: readonly [number, number] = [160, 320];
