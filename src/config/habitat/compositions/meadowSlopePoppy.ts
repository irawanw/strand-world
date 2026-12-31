/* meadowSlopePoppy.ts - the poppy layer (R4, executor 11-09 04:05, no order yet:
 * this is the PLUMBING round, the look is the planner's note).
 *
 * Why this is a file of its own: `meadowSlope.ts` is at 393 of the 399-line cap,
 * and a layer that needs its whole argument written down does not fit in 6 lines.
 *
 * What is new here is not the numbers, it is `planted`. The forb bake skips a
 * species the shipped table parks (`world/scatter/flowerField.ts`:
 * `if (!s.planted) continue`), so until a layer could say `planted` a composition
 * could only RESHAPE a species already in the field - it could never introduce
 * one. The poppy is exactly that case: `FLOWER_COMPOSITION_V1.species.poppy` is
 * parked, and its geometry, form table and shader pack all already exist (the
 * "A1 poppy" work), so the species has been waiting on this word.
 *
 * The numbers come from the parked `poppy-parked` solve, which measured this
 * square with tools/flower_map.mjs rather than copying the daisy:
 *  - a SPLASH, not a band. The first pass gave it the daisy's 45 x 3 m drift and
 *    the lab's whole plot fell inside one drift: 72 % cover, mean w 0.564. A
 *    drift longer than the view is a wall, so the drift is SHORTER than the plot
 *    it should appear in (12 x 8 m) with a 3 m patch - what Papaver actually is.
 *  - `driftCover` / `patchCover` are NOISE THRESHOLDS (smoothstep from the
 *    threshold up to threshold+edge), so RAISING them SHRINKS the area. The row is
 *    yarrow's shape (3.4 % over 600 m) at the poppy's short wavelength.
 *  - NO aspect gate. `sun` is the slope's ASPECT, and light is what the poppy
 *    wants - a flat or gently rounded verge has plenty of it. Gating on aspect
 *    left the species at w ~0.001 over 600 m. Dryness and convexity carry it.
 *
 * Inputs: nothing. Outputs: MEADOW_POPPY_LAYER, one entry of the composition.
 * Invariants: read only while the habitat lab is armed, so the shipped field's
 * poppy stays parked and the live golden cannot move. `headAboveM` is DELIBERATELY
 * absent: the head-over-sward target is a look decision (R1 solved it for the
 * three species already in the field) and belongs with the R4 look note, not here.
 * BLOCKED (11-09 04:23-04:26, measured on the 3060): `planted: true` makes the
 * browser DIE mid-render with ZERO console output - the signature of a GPU-process
 * fault, not a JS error. Bisected on the same build and the same cam:
 *   `planted: false` + `&habitatLab=1&comp=meadowSlope`  -> 23 s ok
 *   `planted: true`  + the same query                    -> Chrome dies, no plate
 *   `planted: true`  + `?nhp=0` (poppy near-head MESH off) -> still dies
 *   lab off (shipped field)                              -> 29 s ok, species [618,1112,19]
 * So the fault is in the forb PLANT draw the moment a species-3 instance exists,
 * not in the poppy head mesh: the poppy's near-head material and template are
 * built at boot but have never been DRAWN with instances, and the shipped field
 * has never held one. `speciesPick` maps species 3 onto the yarrow's component
 * safely, so the suspect is further down the plant path. `planted: false` keeps
 * the layer, the slot, the bridge and the numbers in place and the world exactly
 * as it was; flipping the word is A1's job (docs/G13_HABITAT.md 7).
 * How to change safely: TUNING row per number moved, then `tools/flower_map.mjs
 * --square 80 --lab` for the cover (17.7 %, drift 33 x 21 m, stragglers 0.06 % at
 * seed 7 as written) and a plate at p1 / m2 with `&habitatLab=1`. */
import type { HabitatLayer } from '../../../world/habitat/composition';

export const MEADOW_POPPY_LAYER: HabitatLayer = {
  slot: 'poppy',
  planted: false, // BLOCKED on the species-3 GPU fault, see the header; flip to true with A1
  bands: {
    moisture: [0.05, 0.25, 0.62, 0.85],
    sun: [-1, -1, 1, 1],
    curvature: [-0.3, 0, 0.7, 1],
    slopeDeg: [0, 3, 26, 34]
  },
  /* Papaver germinates on ground that has been turned: the worn line's verge
   * first, a stone's disturbed foot second. `rock` is the one co-location the lab
   * can measure today besides the trail (bank and hollow still have no index). */
  colocate: [
    { near: 'trail', withinM: 1.5, gain: 3 },
    { near: 'rock', withinM: 2, gain: 1.6 }
  ],
  driftLongM: 12,
  driftBandHM: 8,
  driftCover: 0.44,
  driftEdge: 0.08,
  patchM: 3,
  patchCover: 0.5,
  stragglerRate: 0.006,
  density: 1,
  clumpPlants: [1, 4],
  clumpSigmaM: 0.55
};
