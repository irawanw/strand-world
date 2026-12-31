/* waterPasses.ts - the sea's two offscreen scene passes and the seabed light
 * net: what each pass DRAWS, at what scale, and whether the caustic pass runs.
 * Purpose: the refraction and reflection targets are full `renderer.render()`
 * calls - geometry-bound, more expensive than the main frame's own draw - so
 * their content list IS their cost and belongs in one config block.
 * How to change safely: `passesContent` maps to the tier lists in
 * `render/shared/seaPassHidden.ts:hiddenTiersFor`; a tier that is added to a
 * pass must be priced on the 3060 (`sea.refract`/`sea.reflect` GPU segments),
 * never shipped on a guess. `?seapass=` and the dev panel switch the three
 * contents in ONE build, so an A/B needs no rebuild. */

/** What the two offscreen sea passes DRAW. The passes are GEOMETRY-bound, so
 * the content list IS the cost:
 * - `full`: the original behaviour - terrain, sky dome and rain, with every
 *   vegetation and scatter group dropped. The baseline the A/B is measured
 *   against.
 * - `opaqueOnly`: the approved set - terrain plus the SEA-OPAQUE scatter (rocks,
 *   trees, palms) in the MIRROR pass, and terrain only in the seabed pass; the
 *   sky dome and rain dropped from both. The dome goes because `water.frag`
 *   already paints the analytic sky (with clouds) into both buffers wherever the
 *   pass left a hole, so rasterising a full-screen raymarched dome into a 0.35
 *   target buys nothing; rocks/trees/palms come BACK into the reflection because
 *   a mirror without the cliffs' boulders and the shore palms does not read as a
 *   mirror, and stay out of the refraction because that buffer is the bed the
 *   light is absorbed through, while the scatter streams pack a whole draw ring
 *   with `frustumCulled = false`, so a second camera re-draws all of it
 *   (measured +12.5 ms of CPU at `sea_shore`). The map is
 *   `shared/seaPassHidden.ts:hiddenTiersFor`.
 * - `bare`: terrain only. The measurement floor, used to price the dome and the
 *   scatter. */
export type SeaPassContent = 'full' | 'opaqueOnly' | 'bare';
/** Every legal `SeaPassContent`, in the order the dev panel lists them.
 * `core/config.ts` validates `?seapass=` against this, so a typo in a shot URL
 * falls back to the tuning instead of silently drawing the wrong content. */
export const SEA_PASS_CONTENTS = ['full', 'opaqueOnly', 'bare'] as const;

/** The refraction buffers: the opaque scene plus its depth, rendered at `scale`
 * of the canvas before the water pass and sampled by `water.frag` for true
 * depth absorption. `sceneBuffers.ts` skips the pass when the sea plane is not
 * in the frustum, which is every inland pose. */
export interface SceneBufferTuning {
  enabled: boolean;
  scale: number;
}

/** The mirrored planar reflection: the scene drawn by a camera mirrored about
 * the sea plane with an oblique near plane (Lengyel), half-res, alpha-cleared so
 * the analytic sky shows through wherever nothing was drawn. It is a SECOND full
 * scene render, so the `low` preset turns it off (App.ts). */
export interface ReflectionTuning {
  enabled: boolean;
  scale: number;
}

/** The seabed's light net: the caustic pass (render/water/caustics.ts) splats
 * the 12 m cascade's refraction onto three slice depths, and the terrain
 * multiplies its direct sun by the result. ~0.3 ms on a desktop GPU, and
 * invisible in muddy water, so it is a switch as well as a gain. */
export interface CausticsTuning {
  /** Off skips the pass and leaves the bed's sun multiplier at 1. */
  enabled: boolean;
  /** How much of the net reaches the bed: 0 is a flat sun, 1 is the pass's own contrast. */
  gain: number;
}
