/* seaPassFade.ts - how strongly the sea's two offscreen passes show, 0..1.
 * Purpose: the passes start when water comes within `passesRangeM`; showing them at
 * full strength at once changed the colour of the whole sea in one frame (a pop).
 * Inputs: last weight, whether water is in range, seconds of sim time, a camera jump.
 * Outputs: the next weight, which the sea shader uses to blend the passes in.
 * Invariants: linear in time, FADE_S for the full way; a teleport or the first frame
 * takes the final value at once, because there is no earlier picture to blend from.
 * How to change safely: while the weight is above 0 out of range both passes still
 * draw, so a longer FADE_S costs that much longer after leaving the shore. */

/** Seconds for a full fade. */
export const FADE_S = 1.5;
/** A camera move (m) in one frame that is a teleport, not travel. */
export const JUMP_M = 60;

export function passWeight(prev: number, inRange: boolean, dtS: number, jumped: boolean): number {
  const goal = inRange ? 1 : 0;
  if (jumped) return goal;
  const step = Math.max(0, dtS) / FADE_S;
  return goal > prev ? Math.min(goal, prev + step) : Math.max(goal, prev - step);
}
