/* meadowSlopePlume.ts - the grass-plume layer (R2 CP2.7, docs/realism/R2_grass.md).
 *
 * Why a file of its own: `meadowSlope.ts` sits at the 399-line cap; a full layer
 * does not fit in the margin (the poppy's round did the same, meadowSlopePoppy.ts).
 *
 * The fifth forb (species 4, `grassPlume`): a 0.55-0.95 m culm ending in a seed
 * spike drawn as two crossed textured cards - no near-head mesh, no disc. The
 * card texture is baked once at boot (render/veg/plumeCardBake.ts, CP2.6) and
 * its linear mean paints the card beyond grass.plume.farM.
 *
 * The brief's numbers, with the drift rules the poppy round learned:
 *  - `driftCover`/`patchCover` are NOISE THRESHOLDS - raising them SHRINKS the
 *    area; a drift LONGER than the view reads as a wall. 14 x 6 m keeps the
 *    plume drifts shorter than the plot, so they read as drifts, not bands.
 *  - NO aspect gate (light is what it wants; aspect gating starves any species).
 *  - moisture 0.35-0.8 and slope <= 28 deg are the brief's band, written as the
 *    four-point ramps flowerField multiplies.
 *
 * Inputs: nothing. Outputs: MEADOW_PLUME_LAYER, one entry of the composition.
 * Invariants: read only while the habitat lab is armed, so the shipped field
 * keeps its parked row and the live golden cannot move; `?rk=PLUME` disarms the
 * species again for the on/off plate pair (render/veg/forbCells.ts).
 * How to change safely: one number per commit, then `tools/flower_map.mjs
 * --square 80 --lab` for the cover before any plate. */
import type { HabitatLayer } from '../../../world/habitat/composition';

export const MEADOW_PLUME_LAYER: HabitatLayer = {
  slot: 'seedPlume',
  planted: true,
  bands: {
    moisture: [0.2, 0.35, 0.8, 0.9], // the brief's [0.35, 0.8] as a ramp
    slopeDeg: [0, 3, 28, 34] // the brief's [0, 28]
  },
  driftLongM: 14,
  /* 2 m of HEIGHT band, not the brief's 6. Measured with tools/flower_map.mjs
   * --lab over 120 m at c1: at bandHM 6 the ribbon noise turns over along the
   * contour too slowly and the drift measured 59 x 36 m (L/W 1.7) - a wall, the
   * poppy's failure mode (TRACKER 11-08). At 2 the drift follows the contour and
   * measures like the daisy's (L/W ~3.5). */
  driftBandHM: 2,
  /* THRESHOLDS on noise*0.5+0.5, so a BIGGER number is a SMALLER area (the poppy
   * lesson again). The brief's 0.3 measured cover 61 % with mean weight 0.588;
   * these land the plume between the dandelion (7.6 %) and the daisy (27.9 %). */
  driftCover: 0.45,
  driftEdge: 0.12,
  patchM: 5,
  patchCover: 0.42,
  stragglerRate: 0.004,
  /* The habitat layer's `density` is a documentation number for a forb slot: the
   * forb field bakes its own per-cell count (world/scatter/forbs.ts clumpHit),
   * and ONE clump per 2 m cell capped at `clumpRateMax` 0.55 means the plants per
   * m2 inside a drift is mean(clumpPlants) x 0.55 / 4. The brief's [4, 12] gives
   * 1.1/m2 - under the brief's own 2-6 target - so the clump is [10, 20]. */
  density: 3.5,
  clumpPlants: [10, 20],
  clumpSigmaM: 1.2
};
