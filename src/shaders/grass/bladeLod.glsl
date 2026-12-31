/* grass/bladeLod.glsl - row-snap blade LOD (`?gLod=1`): screen-budget segment LOD.

   A 7-row curved blade drawn 8 px tall wastes 6 of its segments; the rasterizer
   pays a vertex + triangle per row no pixel can resolve. This snaps the vertex's
   `up` to a uniform lattice of nSeg levels, nSeg = projected blade height / 2 px
   (never a triangle edge below ~2 px), clamped to [1, 7] - the far end collapses
   the blade to a single quad, the same shape ROWS_FLAT already draws, but by
   projected size instead of tier index.

   No pops: nSeg is CONTINUOUS (no rounding), so the lattice levels slide as the
   blade nears or leaves; and the snap is blended by w over [60, 90] px so above
   90 px the blade keeps its exact rows (the golden image is untouched near the
   camera). Density drop stays the vKeep dissolve - this file only changes the
   per-blade segment count, never the blade count.

   Inputs: `up` (position.y, 0 root .. 1 tip .. 1.25 tip-overshoot row) and the
   projected blade height in pixels. Output: the snapped `up`.
   Invariants: the tip-overshoot row (up > 1) never moves (the tip height is the
   silhouette); body rows snap both ways but clamp at 1.0, so two rows landing on
   one level form a zero-area quad the rasterizer drops.
   How to change safely: keep nSeg continuous - rounding it re-introduces the pop
   line the blend exists to remove. Keep the tip row fixed or tips jitter. */

#ifdef G_LOD
/** Pixels of projected blade height one triangle edge is allowed to cover. */
const float G_LOD_PX_PER_SEG = 2.0;
/** len(ROWS_CURVE) - the blade's own row count is the ceiling. */
const float G_LOD_MAX_SEG = 7.0;
/** Above this projected height the blade keeps every row (identity). */
const float G_LOD_NEAR_PX = 60.0;

float bladeLodNSeg(float pxHeight) {
  return clamp(pxHeight / G_LOD_PX_PER_SEG, 1.0, G_LOD_MAX_SEG);
}

/** Snap `up` to the nSeg lattice, blended to identity for near blades. */
float bladeLodUp(float up, float pxHeight) {
  float nSeg = bladeLodNSeg(pxHeight);
  float q = min(floor(up * nSeg + 0.5) / nSeg, 1.0);
  q = up > 1.0 ? up : q; // the tip-overshoot row is the silhouette: never move it
  float w = 1.0 - smoothstep(G_LOD_NEAR_PX, G_LOD_NEAR_PX * 1.5, pxHeight);
  return mix(up, q, w);
}
#endif
