/* config/habitat/compositions/liveTrail.ts - the LIVE meadow, plus a path and
 * nothing else (docs/P3_LIVE_PATH.md P3a, planner 21:25; user: the meadowSlope
 * lab is cartoon and walks at 25-28 fps, the live meadow looks natural at ~50).
 *
 * Purpose: a composition that changes ONE thing - the walked strip is real
 * scanned ground (dry_ground_rocks, rocky_trail_02) chosen by the splat rows -
 * and leaves the rest of the world exactly as the shipped page renders it. It is
 * derived from MEADOW_SLOPE_V1 rather than written out, so the polyline, the
 * widths and the wobble are provably the P1a calm shape and cannot drift.
 *
 * Inputs: MEADOW_SLOPE_V1 (the geometry) and the shipped grass numbers
 * (config/grass.ts GRASS_V1), which this file copies instead of overriding.
 * Outputs: LIVE_TRAIL_V1, registered in ./index.ts as `liveTrail`.
 *
 * Invariants (the P3a rules, each one a line below):
 * - no `grass` opinion: height 1, the shipped pale tip, tone patch off, the
 *   shipped 0.9 m tuft lattice, no clump shape, no carpet lift. The bridge
 *   (config/habitat/grassBridge.ts) then re-derives GRASS_V1's own tuning.
 * - no `grassLook`, no `groundSoften`: absent means the shader's off state.
 * - no forb, bush or rock layers, and a rock skirt with no ring and no paint.
 * - the trail keeps its shape; every procedural dirt gain is 0, so
 *   `trailDirtLook` takes its early return and the surface is the SCAN alone
 *   (the memory rule: no procedural noise stacks). The grass kill and the short
 *   graze band stay armed - a path with grass through it is not a path.
 * How to change safely: this file is data. A new number belongs in TUNING.md,
 * and anything that changes the sward belongs in the grass config, not here. */
import type { HabitatComposition } from '../../../world/habitat/composition';
import { MEADOW_SLOPE_V1 } from './meadowSlope';

/** GRASS_V1's own numbers, spelled as a composition so the lab's bridge is a
 * no-op: `moistHeight [1, 1]`, `dryTip [0.25, .]`, `tonePatchM 0`, `toneStrawK 0`,
 * and a tuft cell of (0.9 + 0.9) / 2 = the kinds' shipped 0.9 m clump cell. */
const LIVE_GRASS = {
  grassSlot: MEADOW_SLOPE_V1.grass.grassSlot,
  tuftMinM: 0.9,
  tuftMaxM: 0.9,
  heightDryFrac: 1,
  heightMoistFrac: 1,
  dryTipFrac: 0.25,
  tonePatchM: 0,
  toneStrawFrac: 0
};

export const LIVE_TRAIL_V1: HabitatComposition = {
  ...MEADOW_SLOPE_V1,
  name: 'liveTrail',
  /* No habitat of its own: the live scatter is the habitat. */
  layers: [],
  /* A rock skirt is required by the type; with a zero ring and zero paint it
   * adds no instances and darkens nothing, so the live boulders stand in the
   * same ground the shipped page gives them. */
  rockSkirt: {
    rockSlot: MEADOW_SLOPE_V1.rockSkirt.rockSlot,
    ringMinM: 0,
    ringMaxM: 0,
    grassRaiseFrac: 0,
    flowerGain: 0,
    soilDarken: 0
  },
  grass: LIVE_GRASS,
  grassOverride: {},
  /* The same path: the P1a polyline, widths, wobble, kill and graze. Its
   * procedural dirt gains are zeroed in MEADOW_TRAIL_STYLE itself (one style
   * table serves the armed composition), so the trodden line, the damp edge and
   * the ruts are OFF and the strip's look is the scanned layers. */
  trail: MEADOW_SLOPE_V1.trail
};
