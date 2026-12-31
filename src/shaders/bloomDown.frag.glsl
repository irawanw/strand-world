// bloomDown.frag.glsl - CP1.11b: halve the bloom chain, one level at a time.
// Purpose: 1/2 -> 1/4 -> 1/8 -> 1/16 -> 1/32. Each step widens the halo by two and
// costs a quarter of the pixels, which is what makes the glow soft instead of a
// bright rim. CP1.11 used a 2x2 box here; the box is why its halo was a SQUARE -
// a separable box down plus a narrow tent up is a box-shaped kernel around a point
// source. This is the 13-tap downsample of Jimenez et al., SIGGRAPH 2014 "Next
// Generation Graphics Techniques" (the Call of Duty / UE5 bloom chain), which
// reaches a wider footprint for the same number of passes.
// Inputs: uSrc - the level above (bloomPrefilter.frag.glsl's output, then this
// one's previous output); uTexel - 1 over the SOURCE size; vUv.
// Outputs: outColor - the weighted neighbourhood, one level down.
// Invariants:
// - The offsets are whole SOURCE texels (+-2 and +-1), so on a target twice the
//   size of the destination the taps cover a 5x5 box around the destination texel.
// - The weights sum to exactly 1: 0.125 + 4 * 0.03125 + 4 * 0.0625 + 4 * 0.125.
//   Anything else would brighten or dim the glow at every level, and the composite
//   divides by the level count, not by a running gain.
// - No threshold and no clamp here: the prefilter decided what glows and already
//   made every value finite. Re-thresholding a blurred level re-sharpens the level
//   it is supposed to be hiding.
// - RawShaderMaterial + GLSL3: explicit precision, explicit `out`, texture().
// How to change safely: adding a level means a smaller target and one more pass;
// keep the smallest edge above a handful of texels or the tent upsample starts
// sampling outside the level.

#include "post/bloomStage.glsl"

vec3 tap(vec2 o) { return texture(uSrc, vUv + o * uTexel).rgb; }

void main() {
  vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
  vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
  vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
  vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
  vec3 o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 +
    (j + k + l + m) * 0.125;
  outColor = vec4(o, 1.0);
}
