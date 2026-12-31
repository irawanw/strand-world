// bloomPrefilter.frag.glsl - CP1.11 + CP1.11b: the first bloom stage, at half the scene.
// Purpose: throw away everything that is not bright, before anything is blurred,
// so the halo costs a fraction of a pixel of work and the ground cannot leak into
// it. Runs once per half-res texel, reading the linear scene target.
// Inputs: uSrc - the half-float scene target (linear, before the tone curve);
// uThreshold / uKnee - REAL_V1.post.bloom.threshold and .knee; uClamp -
// .clampLinear, the input ceiling; uTexel - 1 over the SOURCE (scene) size, so the
// box offsets are source texels; vUv.
// Outputs: outColor - the bright part of this neighbourhood, at 1/2 resolution.
// Invariants:
// - EACH tap goes through bloomSafe() BEFORE the knee: non-finite -> black, else
//   clamped to uClamp. The sun's linear value is past half-float range and CP1.11
//   shipped the disc black: Inf - t is Inf, the knee weight is Inf/Inf = NaN, and
//   NaN in outColor prints black. A clamp of Inf is uClamp, so no Inf enters the
//   knee and no NaN can leave it; the sun still blooms because uClamp is far above
//   the threshold. The clamp alone was NOT enough (CP1.11c): min() does not catch
//   NaN, and a NaN tap came out of min() as uClamp - a full-brightness tap that the
//   chain then smeared into a white disc at distance.
// - The four taps are averaged with Karis weights 1/(1+luma) (ADOPT_PETALWAKE 3 A),
//   here and only here: it is what stops a single bright pixel becoming a blob, and
//   on a uniform neighbourhood - the sun's disc - the weights cancel, so the halo
//   CP1.11b measured does not move.
// - The knee is applied to EACH of the four taps and the results averaged, not
//   to the average. Averaging first divides an isolated bright tip by up to four
//   and can drop it below the threshold: the tips are exactly what must glow.
// - The offsets are +-0.5 SOURCE texels, which is the 2x2 neighbourhood of one
//   destination texel: this is a box downsample, not a blur.
// - RawShaderMaterial + GLSL3: explicit precision, explicit `out`, texture().
// How to change safely: this pass costs 4 texture fetches at half res, the
// cheapest stage in the chain. Keep it linear-in/linear-out - the tone curve is
// still ahead, in the composite. Never move the clamp after the knee: by then the
// Inf is already inside the arithmetic and the disc goes black again.

#include "post/bloomStage.glsl"
#include "post/knee.glsl"

uniform float uThreshold;
uniform float uKnee;
uniform float uClamp;

/** A tap that is not a colour must never bloom: NaN/Inf go to black, everything
 * else is clamped into the chain's own range. `min(NaN, uClamp)` is NOT a guard -
 * on this driver it RETURNS uClamp, which is how a broken pixel became a full
 * brightness tap. CP1.11c. */
vec3 bloomSafe(vec3 c) {
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
  return min(max(c, vec3(0.0)), vec3(uClamp));
}

float bloomTapLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec2 o = uTexel * 0.5;
  vec3 t0 = bloomSafe(texture(uSrc, vUv + vec2(-o.x, -o.y)).rgb);
  vec3 t1 = bloomSafe(texture(uSrc, vUv + vec2(o.x, -o.y)).rgb);
  vec3 t2 = bloomSafe(texture(uSrc, vUv + vec2(-o.x, o.y)).rgb);
  vec3 t3 = bloomSafe(texture(uSrc, vUv + vec2(o.x, o.y)).rgb);
  // Karis weighting, THIS stage only (the one that reads the scene): each tap is
  // worth 1/(1+luma) of the average. Over the sun's disc all four weights are
  // equal, so the sum cancels and the halo of CP1.11b is bit-for-bit what it was;
  // over a lone firefly the bright tap's weight collapses (1/65 at the clamp)
  // while the dark neighbours keep theirs, so one bad pixel can no longer paint a
  // blob. Later levels blur an already-prefiltered buffer and keep the plain
  // weights - re-weighting them would dim the halo without guarding anything.
  float w0 = 1.0 / (1.0 + bloomTapLuma(t0));
  float w1 = 1.0 / (1.0 + bloomTapLuma(t1));
  float w2 = 1.0 / (1.0 + bloomTapLuma(t2));
  float w3 = 1.0 / (1.0 + bloomTapLuma(t3));
  vec3 c = bloomKnee(t0, uThreshold, uKnee) * w0 + bloomKnee(t1, uThreshold, uKnee) * w1 +
    bloomKnee(t2, uThreshold, uKnee) * w2 + bloomKnee(t3, uThreshold, uKnee) * w3;
  // w is in [1/(1+uClamp), 1] per tap, so the sum can never reach zero.
  outColor = vec4(c / (w0 + w1 + w2 + w3), 1.0);
}
