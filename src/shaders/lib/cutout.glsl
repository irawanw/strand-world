// cutout.glsl - the alpha cut that does not delete a minified card.
//
// Inputs: the map, the uv it is fetched at, the near-range threshold. Outputs: the
// threshold to cut at for THIS pixel, and the colour behind the cut (`cutoutColour`).
//
// Why this exists (the V1b "every tree is a bare pole" bug, 10-31): an ez-tree leaf
// sprite covers only ~15% of its 1024^2 texture, and blurring preserves the COVERED
// FRACTION, so every mip level has a mean alpha near 0.15 (measured: 1024 mean 0.15,
// 128 mean 0.15, 32 mean 0.15). A hard `alpha < 0.5` cut therefore does not fade a
// distant card, it deletes it whole - the shader samples mip log2(1024 / cardPx), so
// a card under ~100 px is gone while its trunk stays: 0.66% of the frame rasterised
// as leaf cards, 0.01% survived the 0.5 cut.
//
// The rule: keep the hard threshold down to mip 1, then halve it per mip, floored at
// CUTOUT_FLOOR (0.10). Under the sprite's ~0.15 mip mean the card goes SOLID, which
// is what foliage at 10-100 px should look like; AT the mean it keeps about half its
// texels and paints a regular dot grid (the crowns of `veg_grove`, measured 10-31),
// and at the old 0.02 it also drew the cleared background as a dark halo. The colour
// has to be un-multiplied in the same breath - see `cutoutColour`. This is the
// standard mip-aware cutout used by vegetation renderers (CryVEG-style alpha-test
// decay); it is not alpha blending, so the instanced draws stay unsorted and
// depth-correct.
//
// resolveGlsl does not recurse: every consumer includes this file itself.
#ifndef STRAND_CUTOUT_GLSL
#define STRAND_CUTOUT_GLSL

/* The floor the curve stops at, and the divisor `cutoutColour` guards with. One
 * number because they are one rule: a texel is drawn only when a >= FLOOR, so a
 * drawn texel's `a` is never below FLOOR and the divide is safe. */
const float CUTOUT_FLOOR = 0.10;

/* `base` is the crisp-range threshold (0.5 = the classic half). `uv` must be the
 * exact uv the fetch used: the estimate is the screen-space footprint of that fetch,
 * in texels, and log2 of it is the mip level the hardware will sample.
 *
 * Why the floor is 0.10 and not ~0 (the dot-grid crowns of `veg_grove`, 10-31):
 * every sprite here is mostly empty - an ez-tree leaf sprite measures 0.15 mean
 * alpha at EVERY mip (blurring preserves the covered fraction) and an impostor cell
 * about 0.35 - so a threshold near the mip mean keeps exactly half the card and
 * draws a minified crown as a regular dot grid, while one far under it also draws
 * the cleared background. 0.10 is under both means, so a card goes solid once its
 * leaves are a few pixels wide, and above the between-leaf alpha at mip 0-2, so
 * foliage stays leafy while it is still resolvable. */
float cutoutThreshold(sampler2D map, vec2 uv, float base) {
  vec2 size = vec2(textureSize(map, 0));
  vec2 texel = max(abs(dFdx(uv)), abs(dFdy(uv))) * size;
  float lod = max(log2(max(texel.x, texel.y) + 1e-6), 0.0);
  return max(base * pow(0.5, max(lod - 1.0, 0.0)), CUTOUT_FLOOR);
}

/** The colour behind the cut, called with the SAME fetch the cut used.
 *
 * These maps are rendered with no blending, so inside a silhouette a == 1 and rgb
 * is the albedo; the mip chain then averages covered and cleared texels together,
 * and rgb falls off with a (rgb = albedo x coverage). Sampling a distant card
 * without undoing that paints a crown at albedo x 0.15 - four times too dark, which
 * is why a 500 m tree read as a black mark beside sunlit grass (measured 10-31: tree
 * marks (9,19,4) against ground luma 40). Dividing by `a` recovers the mean COVERED
 * albedo. The cut has already run, so `a` >= CUTOUT_FLOOR; the max() only protects
 * the bark texels of a leaf card, which never reach the cut. */
vec3 cutoutColour(vec3 rgb, float a) {
  return rgb / max(a, CUTOUT_FLOOR);
}

#endif
