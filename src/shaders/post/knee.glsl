// knee.glsl - the bloom brightness threshold with a soft knee (SHADING.md §13).
// Purpose: pick what is bright enough to glow, and by how much, without a hard
// edge. A hard `br > t` test makes a tip flicker as it crosses the threshold and
// makes the halo start as a ring; the knee ramps the weight in over [t-k, t+k].
// Inputs: c - LINEAR colour (this runs before the tone curve, so "bright" means
// above 1.0 in scene-linear, not near 255 on screen); t - the threshold; k - the
// knee half-width, both from REAL_V1.post.bloom.
// Outputs: the part of c that goes into the bloom chain (c * w, w in 0..1).
// Invariants:
// - w never exceeds 1 and the function is continuous: at br = t-k it is 0, at
//   br = t+k it is (t+k-t)/(t+k) < 1, and above that it is the hard ratio.
// - Grey in, grey out: the weight is one scalar for all three channels, so the
//   prefilter cannot shift hue, only brightness.
// - `4.0 * k + 1e-5` guards k = 0 (a hard threshold) without dividing by zero.
// How to change safely: this is the whole of "what glows". t = 1.0 means only
// pixels above display white glow, which is the CP1.11 gate (no halo on
// mid-grey). Lowering t toward 0.5 makes the whole frame bloom - if a pair shows
// a halo on the ground, fix t here, in config, not in the shader.

#ifndef STRAND_BLOOM_KNEE_GLSL
#define STRAND_BLOOM_KNEE_GLSL

/** The bright part of `c`: c * w, with w ramped over [t-k, t+k]. */
vec3 bloomKnee(vec3 c, float t, float k) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - t + k, 0.0, 2.0 * k);
  soft = soft * soft / (4.0 * k + 1e-5);
  float w = max(soft, br - t) / max(br, 1e-5);
  return c * w;
}

#endif
