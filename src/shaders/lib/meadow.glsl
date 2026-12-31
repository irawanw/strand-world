/* meadow.glsl - the ONE meadow-base colour:
 * the gap floor under the grass AND the soil the blades are pulled toward are
 * the SAME function of world position, so ground and blades can never paint
 * two different meadows (the 11-04 "watermelon from the terrain" report: the
 * floor was a 0.65-darkened single lush green - golf-tee saturated).
 *
 * meadowBase(xz, dry) is a MIX, not one green (docs/G5C_NO_COLOUR_BAND.md §6.1):
 *   lush yellow-green  -> straw (cap uMeadow.x, was 0.18),
 *   ~uMeadow.z dead-thatch brown (sRGB ~95,80,50 - ref 01's gaps are brown-
 *   green thatch, not black-green),
 *   and a 4-12 m HUE patch field (greener / yellower / tan, as in ref 01 mid):
 *   the patch noise shifts the straw and thatch MIX weights, not brightness.
 * The old `* 0.65` floor darkening is gone; uMeadow.w (value ~0.9-1.0) is the
 * only value scalar. World-position only (rule: the colour may not depend
 * on distance or view).
 *
 * Inputs: xz world metres; dry 0..1 (the shared grassClump dry field the
 * blades and the ground already read). Output: linear albedo.
 *
 * Uniforms (groundUniforms.ts + grassMaterial.ts, SAME values from
 * GRASS_V1.meadow): uMeadowLush/uMeadowStraw/uMeadowThatch vec3 linear,
 * uMeadow = (strawCap, patchGain, thatchMix, value).
 *
 * How to change safely: the palette lives ONLY in config/grass.ts meadow -
 * both call sites (lib/ground.glsl grassCol + moss grassCap, grass.vert.glsl
 * soil) recompile from these uniforms; never re-add a per-call-site colour.
 * Requires lib/hash.glsl (grassClump) included first. */
#ifndef STRAND_MEADOW_GLSL
#define STRAND_MEADOW_GLSL

#include "lib/hash.glsl"

uniform vec3 uMeadowLush;
uniform vec3 uMeadowStraw;
uniform vec3 uMeadowThatch;
uniform vec4 uMeadow; // strawCap, patchGain, thatchMix, value
/* straw SHARE (base, dryMax) - the same
 * fraction the blades draw and the floor averages - and the floor:blade
 * calibration factor (calibrated once at hill_near, docs §7). */
uniform vec2 uStrawShare;
uniform float uFloorBladeGain;
uniform vec3 uTonePull; // the blade albedo pull (`?gTone`, config/grass/tone.ts); (1,1,1) = OFF.
// Declared HERE (moved from grass/bladeUniforms.glsl) so bladeMeanCol below can apply it:
// the floor under the sward then agrees with the tone-pulled blades it is the mean of.

vec3 meadowBase(vec2 xz, float dry) {
  /* Hue patches, not brightness patches: the 8 m field swings green<->straw,
   * the 5 m field swings the thatch share (tan). Both are the shared
   * grassClump value noise (1 m cells), so 8 m / 5 m features, no tiling. */
  float pStraw = (grassClump(xz / 8.0 + 13.0) - 0.5) * uMeadow.y;
  float pThatch = (grassClump(xz / 5.0 + 71.0) - 0.5) * uMeadow.y;
  float strawT = clamp(min(uMeadow.x, dry) + pStraw, 0.0, uMeadow.x);
  float thatchT = clamp(uMeadow.z + pThatch, 0.0, 0.45);
  vec3 c = mix(uMeadowLush, uMeadowStraw, strawT);
  c = mix(c, uMeadowThatch, thatchT);
  return c * uMeadow.w;
}

/* The straw fraction at a dryness value: the blades draw
 * `step(perBladeHash, share)` of this, the floor IS its colour mix - one
 * number, one colour per world position. */
float meadowStrawShare(float dry) {
  return mix(uStrawShare.x, uStrawShare.y, clamp(dry, 0.0, 1.0));
}

/* bladeMeanCol - THE ruling function: the floor
 * under the grass is the coverage-weighted MEAN colour of the blades at the
 * same xz, as rendered (root-to-tip and lighting averaged into
 * uFloorBladeGain, the `?gTone` albedo pull in uTonePull). The blades' per-blade
 * draw averages to `share`, their hue/curvature jitters average to 1, so the
 * mean is the palette mix below, tone-pulled exactly as bladeColourRaw pulls
 * each blade. The blade palette (GRASS_V1.grass lush/straw, passed in - both
 * call sites declare uLushColour/uStrawColour AFTER this chunk) is the source:
 * the floor matches the BLADES, not the other way round. */
vec3 bladeMeanCol(vec3 lush, vec3 straw, float dry) {
  return mix(lush, straw, meadowStrawShare(dry)) * uFloorBladeGain * uTonePull;
}

#endif
