// dither.glsl - the far dissolve's screen door, in one copy, because two passes
// have to dissolve identically: the rocks (scatter.frag) and the shrubs
// (bush.frag). A shared chunk rather than two copies is the difference between
// one artifact and two to chase.
//
// Inputs: gl_FragCoord (implicit). Outputs: bayer4 -> the 4x4 threshold 0..1,
// dissolve(keep) -> discards the pixel when keep says it is not drawn.
// Model: a 4x4 ordered dither, HARD on/off per pixel - never an alpha blend - so
// instanced draws need no sorting, no depth-write change, and cannot brighten the
// fog behind them (the reason PV-a chose it).
//
// resolveGlsl does not recurse: every consumer includes this file itself.
#ifndef STRAND_DITHER_GLSL
#define STRAND_DITHER_GLSL

/* 4x4 ordered dither, computed instead of tabled (a const array indexed by a
 * non-constant is not portable GLSL). B2[a][b] = (2a + 3b) mod 4, and the 4x4
 * matrix is the standard recursion 4*B2 + quadrant, which reproduces
 *   0  8  2 10 / 12  4 14  6 / 3 11  1  9 / 15  7 13  5. */
float bayer4(vec2 px) {
  vec2 i = floor(mod(px, 4.0));
  vec2 lo = mod(i, 2.0);
  vec2 hi = floor(i / 2.0);
  float a = mod(2.0 * lo.x + 3.0 * lo.y, 4.0);
  float b = mod(2.0 * hi.x + 3.0 * hi.y, 4.0);
  return (4.0 * a + b + 0.5) / 16.0;
}

/** `keep` 1 = solid, 0 = gone (the vertex shader computed it from the distance).
 * Call it FIRST in main(): a pixel that is not drawn must not pay for fetches. */
void dissolve(float keep) {
#ifndef OPAQUE_LEAF
  // HQ2: a settled crown has no fade to dissolve. The opaque variant compiles the
  // discard OUT (not just the call) so the generated WGSL has zero discard and the
  // GPU can keep early-Z. Other consumers never define OPAQUE_LEAF: unchanged.
  // R6h: a NEGATIVE keep is the outgoing half of a mesh/impostor hand-off: the
  // impostor keeps bayer > |keep|, so the two draws are complementary (no hole/overlap).
  float h = bayer4(gl_FragCoord.xy), k = abs(keep);
  bool drawn = keep < 0.0 ? (h > k) : (h <= k);
  if (keep < 1.0 && !drawn) discard;
#endif
}

#endif
