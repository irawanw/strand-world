// bloomUp.frag.glsl - CP1.11: put a coarse level back into the finer one.
// Purpose: 1/8 -> 1/4 -> 1/2. The coarse level is what carries the wide, soft
// part of the halo; adding it back with a tent keeps that softness while the
// finer level keeps its own detail, which is what makes the result a glow rather
// than a blurred copy of the sun.
// Inputs: uSrc - the coarser level; uTexel - `post.bloom.radius` over the SOURCE
// (coarse) size, NOT the destination's: the tent is a filter on the coarse level,
// so its taps must step in coarse texels. At 1/destination they land half a coarse
// texel apart, the whole kernel stays inside one coarse texel, and the halo keeps
// the square shape of the down box (CP1.11's failure); vUv.
// Outputs: outColor - the tent-filtered coarse level, which the fixed-function
// blend ADDS to the finer level already in the target (AdditiveBlending on the
// material, so the target is never read while it is written).
// Invariants:
// - The kernel is [1 2 1; 2 4 2; 1 2 1] / 16: corners 1, edges 2, centre 4,
//   weights summing to 1. It is a filter, not a knob - changing a weight changes
//   the shape of every halo in the frame.
// - Additive, not overwrite: overwriting would throw the downsampled detail away
//   and leave the blocky 1/8 level visible at 1/2.
// - RawShaderMaterial + GLSL3: explicit precision, explicit `out`, texture().
// How to change safely: squares in a 3x crop of the halo mean `uTexel` is still
// 1/destination, or the chain runs fewer levels than `post.bloom.levels`, or this
// pass was skipped and the composite samples a level nobody tent-filtered.

#include "post/bloomStage.glsl"

void main() {
  vec3 corners = texture(uSrc, vUv + vec2(-uTexel.x, -uTexel.y)).rgb +
    texture(uSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb +
    texture(uSrc, vUv + vec2(-uTexel.x, uTexel.y)).rgb +
    texture(uSrc, vUv + vec2(uTexel.x, uTexel.y)).rgb;
  vec3 edges = texture(uSrc, vUv + vec2(-uTexel.x, 0.0)).rgb + texture(uSrc, vUv + vec2(uTexel.x, 0.0)).rgb +
    texture(uSrc, vUv + vec2(0.0, -uTexel.y)).rgb + texture(uSrc, vUv + vec2(0.0, uTexel.y)).rgb;
  vec3 centre = texture(uSrc, vUv).rgb;
  outColor = vec4((corners + edges * 2.0 + centre * 4.0) * (1.0 / 16.0), 1.0);
}
