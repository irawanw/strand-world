/* meadowSlopeRocks.ts - the numbers that plant this plot's boulders IN the
 * ground (docs/G13_HABITAT.md 5 H5, R2 planner 00:16).
 *
 * Purpose: the review says a rock is DROPPED ON the hillside - it sits on the
 * surface, the meadow grass comes up to a hard line at its base, and there is no
 * soil at its foot. The fix is three things the refs all have: the stone is sunk
 * by a share of its own height, there is a ring of trodden, darker, less green
 * ground where it meets the sward, and the grass dips against it instead of
 * standing through its base. This file is that data; the composition names the
 * slot, the gate (config/habitat/labLayerScore.ts) answers it, and the consumers
 * (render/scatter/scatterSystem.ts for the sink, habitatRockIndex.ts for the
 * ring's three uniforms) read it only while the habitat lab is armed.
 *
 * Inputs: none. Outputs: MEADOW_ROCK_FEET, spread into the composition's rock
 * layer.
 *
 * Invariants: the foot ring is 0.5 m, one texel of the ring window
 * (shared/maskWindow.ts), because the review says the ref has almost no bare
 * soil: the grass grows right up to the stone. At that width the shape is carried
 * by the breakup (`footBreakFrac`) and by what happens ON the blades
 * (`footShadeFrac`), not by a wide painted band. Every field here is a composition field (world/habitat/
 * composition.ts validates it) and nothing in this file reaches the live field -
 * unarmed the gate answers null, the scatter keeps ROCK_TUNING.sinkFrac and the
 * ring uniforms stay 0, which is the shipped world pixel for pixel.
 *
 * How to change safely: these four numbers are the whole feature; they are
 * indexed in docs/TUNING.md under "a rock sits on top of the ground". Re-shoot
 * bench/review/R2_sheet.png after moving one (tools/hab_rocks.mjs prints where
 * the rocks are). */
import type { HabitatLayer } from '../../../world/habitat/composition';

/** The foot of a boulder in this meadow: sunk 42 % of its own height (the
 * scatter kind's own 0.35 leaves the widest stones on a visible lip), a 0.9 m
 * ring of trodden ground - inside the 0.5-1.5 m skirt the flower ring already
 * uses - that reads 55 % as dirt, and a sward that dips 35 % right at the stone. */
export const MEADOW_ROCK_FEET: Pick<
  HabitatLayer,
  | 'sinkFrac'
  | 'footRingM'
  | 'footDirtFrac'
  | 'footTint'
  | 'grassTuckFrac'
  | 'footJitterFrac'
  | 'grassLeanFrac'
  | 'footBreakFrac'
  | 'footShadeFrac'
> = {
  sinkFrac: 0.65,
  footRingM: 0.5,
  footDirtFrac: 0.42,
  /* the ground's own brightness times this: drained of green, a little warm */
  footTint: [0.46, 0.42, 0.36],
  grassTuckFrac: 0.9,
  /* the outer border of the foot is ragged by +- a quarter of its own radius:
   * enough that no two stones' feet are the same shape, not enough that the ring
   * breaks into islands at 0.5 m per mask texel. */
  footJitterFrac: 0.5,
  /* R2e (planner 02:56): "broken by sward rather than a solid band". A second
   * hash, blocked to 2x2 texels (1 m clumps), opens gaps the grass grows back
   * into, so the foot reads as a broken line of soil at the contact. */
  footBreakFrac: 0.45,
  /* R2e: the darkening moves ONTO the blades - the stone shades the sward at its
   * foot, which is what the refs show, instead of the ground going near-black. */
  footShadeFrac: 0.5,
  /* the blades nearest the stone lie against it: 0.9 rad of tip lean at full
   * ring weight, the same order as a hard wind lean, easing back to zero by the
   * ring edge (R2b: "shorter and leaning against the stone, then back to full
   * height by the ring edge"). */
  grassLeanFrac: 0.9
};
