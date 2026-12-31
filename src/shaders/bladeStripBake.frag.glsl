// bladeStripBake.frag.glsl - CP2.3 R2: the blade's albedo strip, baked once at boot.
// Purpose: draw the surface detail ONE real blade carries - a lighter midrib down the
//   middle, a few darker veins either side of it, per-column speckle, and two MASKS:
//   a browned tip and a yellowed root. The blade pass then reads this with a single
//   fetch (CP2.4) instead of growing noise in the fragment shader: the detail is
//   texture bandwidth, not ALU, and it is the SAME detail on every blade only in
//   SHAPE - each blade maps it with its own hash, so nothing repeats on screen.
// Inputs: vUv - u ALONG the blade (0 = root, 1 = tip), v ACROSS (0..1).
//   uRib = (midrib half-width in v, midrib light gain), uVein = (vein count,
//   vein dark gain, vein half-width), uTip = (browning start u, raggedness, yellow
//   root end u), uSpeckle = column luminance amplitude, uSeed = the bake seed.
// Outputs: R = luminance multiplier HALVED (see the encode below), G = the browned-tip
//   mask, B = the yellow-root mask. A = 1.
// Invariants: no runtime noise and no world data - the same 256x32 tile every boot
//   (uSeed comes from core/rng, so a golden diff never sees the bake move); the R
//   channel is at its identity and both masks 0 where a feature is switched off, so
//   the OFF arm's stand-in texel (0.5, 0, 0, 1) is the exact identity; the midrib and
//   the veins are GAINS around 1, never colours - the strip must not be able to change
//   the sward's hue, only its value (the G/R gate lives in CP2.4).
// The gain encode: the target is RGBA8, so a raw multiplier would clamp at 1.0 and a
//   midrib LIGHTER than the blade (config `midribLight` 1.12) would bake as 1.0 - a
//   rib that cannot be bright. R therefore stores `lum * 0.5` (range 0..2 gains) and
//   CP2.4 decodes with `* 2.0`. The constant lives in render/grass/bladeStripBake.ts
//   as STRIP_GAIN_ENCODE and a test ties the three places together.
// How to change safely: the loop bound 8 is the vein-count ceiling, so keep it >=
//   config's `veins`; `h1` is a BAKE-time hash only (never call it per frame, and
//   never from the blade shader - the runtime must stay noise-free); keep the three
//   channels' meaning, because CP2.4 multiplies R and mixes with the two masks.
// Technique: procedural leaf texturing (midrib + parallel veins) - the veins are
//   evenly spaced in v from the midrib outward, which is how monocot leaves run.
precision highp float;

uniform vec4 uRib;
uniform vec4 uVein;
uniform vec4 uTip;
uniform float uSpeckle;
uniform float uSeed;
varying vec2 vUv;

float h1(float x) { return fract(sin(x * 127.1 + uSeed) * 43758.5453); } // bake-time hash only

void main() {
  float u = vUv.x, v = vUv.y, lum = 1.0;
  lum *= mix(1.0, uRib.y, 1.0 - smoothstep(0.0, uRib.x, abs(v - 0.5))); // midrib lighter
  for (int i = 1; i <= 8; i++) {
    if (float(i) > uVein.x) break;
    float vp = 0.5 + (float(i) / (uVein.x + 1.0)) * (v < 0.5 ? -0.5 : 0.5) * 0.9;
    lum *= mix(1.0, uVein.y, 1.0 - smoothstep(0.0, uVein.z, abs(v - vp))); // veins darker
  }
  lum *= 1.0 + (h1(floor(u * 256.0)) - 0.5) * uSpeckle; // per-column speckle
  float rag = (h1(floor(v * 32.0) + 7.0) - 0.5) * uTip.y;
  float tip = smoothstep(uTip.x + rag, 1.0, u); // browned tip mask
  float root = 1.0 - smoothstep(0.0, uTip.z, u); // yellow root mask
  // R is halved: an 8-bit target clamps at 1.0 and the midrib's gain is above 1.
  gl_FragColor = vec4(lum * 0.5, tip, root, 1.0);
}
