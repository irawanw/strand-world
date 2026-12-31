/** src/config/grass/bladeArms.ts - the blade-detail arms a HABITAT COMPOSITION turns on.
 *
 * Purpose: `?gCrease=&gSpread=&gBack=&gVein=&gKink=&gHair=` (core/config) are the only way the six
 * blade-detail features have ever been reached, so a look can only be judged by hand-typing a URL.
 * R1a of docs/R1_GRASS.md wants the meadow plot to WEAR the look, so the composition carries the
 * six switches and this file hands them to the two grass bridges.
 *
 * Inputs: the armed lab composition. Output: six 0/1 numbers, the same shape the URL flags carry.
 *
 * Invariants: OUTSIDE the lab this is all zeros, so `Math.max(urlFlag, arm)` in the bridges returns
 * the URL flag and the shipped page compiles the blades it compiles today - the reason the live
 * goldens stay 0.000. Each entry is a switch, not a amount: the shipped number per feature already
 * lives in config/grass/bladeDetail.ts (`BLADE_LOOK_V1`), and one arm can be turned off there to
 * price it without the others.
 *
 * How to change safely: add the key to `BladeDetailArms` (world/habitat/composition.ts), give every
 * composition that wants it a value, and keep the OFF row all-zero - a non-zero default here would
 * arm the look on the live page. */

import { habitatLabComposition } from '../habitatLab';
import type { BladeDetailArms } from '../../world/habitat/composition';

/** Every arm off: what the live page reads, and what a plot without `grassLook` reads. */
const ARMS_OFF: BladeDetailArms = { crease: 0, spread: 0, back: 0, vein: 0, kink: 0, hair: 0 };

/** The blade-detail arms of the armed plot, or all zeros when the lab is closed. */
export function labBladeArms(): BladeDetailArms {
  return habitatLabComposition()?.grassLook ?? ARMS_OFF;
}
