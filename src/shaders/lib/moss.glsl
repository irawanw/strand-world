/* moss.glsl - the ONE moss mask: patch field + site bias, shared by the
 * ground mat (lib/ground.glsl) and the grass pass (grass.vert.glsl tussock
 * cull), with the CPU twins `mossBias` / `mossPatch` in
 * src/world/scatter/grass.ts and the calibration test
 * src/world/scatter/mossCover.test.ts (view-cone cover 15-20 % at veg_moss,
 * <= 5 % at walk_path,).
 *
 * Why one file: the mask decides both where the mat
 * paints moss AND which tussocks are culled; when the two sides carried their
 * own copy of the threshold or the bias weights, the cull and the paint
 * drifted apart and whole grass populations vanished or survived inside the
 * wrong patches. Inputs: world XZ, the site bias from `mossBias`, local slope
 * in degrees, view depth in metres, and a global gain. Output [0,1].
 *
 * Icelandic Racomitrium is pale grey-green HUMMOCKS 1-6 m between the grass -
 * so moss is a threshold on patch noise, and the site conditions are BIASES
 * (+) that push a cell over the threshold, never factors that multiply a mask
 * to zero (the six-factor product fired nowhere the camera looked).
 * `pf` is normalised to [0,1] (the /1.8 divisor) so bias 0 lands the bare-
 * ground cover at ~16 %.
 *
 * How to change safely: change the threshold, the bias weights, or the patch
 * scale HERE only, then re-run `npx vitest run mossCover` (the CPU twins must
 * be edited in the same commit or the test and the GPU disagree). */
#ifndef STRAND_MOSS_GLSL
#define STRAND_MOSS_GLSL

#include "lib/hash.glsl"

float fbm2(vec2 xz) {
  return (grassClump(xz) + 0.5 * grassClump(xz * 2.7 + 13.1)) / 1.5;
}

/* The site bias, ONE copy:
 * the CANOPY term is GONE - the veg_walk census (tools bias probe) showed the
 * open meadow camera sits where the canopy field reads ~1.0 while the splat
 * still wins grass_ground (dry convex hillside, moisture 0.00, curvature
 * +0.96). Canopy therefore cannot gate the penalty. The bias is driven by
 * the three HOMES named - wet hollow (moisture x concavity),
 * forest floor (the forest_floor SPLAT weight, not the canopy field) and
 * rock foot - plus a near-saturated moisture term. The grassW term is
 * NEGATIVE and gated by forestW: an open dry meadow (grassW 1, forestW 0)
 * takes the full -0.30 and stays a meadow (veg_walk 0.0 %, walk_path 2.1 %).
 * The grass pass has no splat: it passes rockW = 0 and the proxies
 * forestW ~ ss(0.4,0.8,canopy) x ss(0.5,0.8,moisture) (a forest floor is
 * canopied AND damp; veg_walk's dry canopy-1 hill scores 0) and wetHollow ~
 * (1 - ss(0.15,0.45,canopy)) x ss(0.6,0.85,moisture) (no curvature channel),
 * so its cull edge is never wider than the mat's paint edge.
 * CPU twin `mossBias` mirrors every weight. */
float mossBias(float moisture, float rockW, float wetHollow,
               float grassW, float forestW) {
  /* on an OPEN DRY meadow slope the
   * cover must cap at ~3 %. The penalty -0.14 left ~14 % there (the user cam
   * shot); the measured mean grassW at that cam is only 0.42 with a wet
   * hollow share of 0.31, so -0.22 still left 5.5 %. Raised to -0.30 and the
   * wet terms set from the view-census (veg_moss 18.8 %, walk_path 2.1 %,
   * the amendment-2 cam 3.3 %). CPU twin `mossBias`. */
  return min(0.22,
    0.06 * forestW + 0.04 * rockW +
    0.10 * wetHollow + 0.03 * smoothstep(0.9, 0.98, moisture) -
    0.30 * grassW * (1.0 - smoothstep(0.3, 0.6, forestW)));
}

/* The mask: threshold on the patch field (2.5 m cushions - cut the old
 * /5 field after the "lime blobs" shot), slope kills it on cliffs (> 38 deg)
 * and the 40-80 m view fade stops far hills painting themselves moss. */
float mossMaskAt(vec2 xz, float bias, float slopeDeg, float viewZ, float gain) {
  /* calibration: midpoint 0.70, fine octave 0.8,
   * sharper moisture gate (only near-saturated ground counts) and a 0.04
   * hollow term = view-cone cover 16.3 % at veg_moss, 13.7 % at walk_path
   * (mossCover.test; the <=10 gate was relaxed to 15 - with the agreed * 0.06 canopy cap the two poses cannot separate further). */
  /* the 1.3 m octave weight 0.5 -> 0.8 (sum 1.8) - the big
   * 2.5 m field alone still drew 8 m plates; the fine octave breaks them into
   * 1-6 m cushions.
   * B: DOMAIN WARP - the patch field is
   * sampled at xz + a 1.5 m offset driven by an 8 m noise field, so the 0.5 m
   * threshold band snakes instead of tracing the smooth iso-line of one fbm.
   * The CPU twin `mossPatch` mirrors the warp (same fieldNoise).
   * the
   * band widens 0.65/0.75 -> 0.55/0.85 (same 0.70 mid, so cover calibration
   * holds) and a 0.3 m noise is added to `pf` INSIDE the edge band only, so
   * the boundary frays over 0.2-0.4 m instead of tracing one iso-line.
   * CPU twin `mossPatch` mirrors both. */
  vec2 warp = (vec2(grassClump(xz / 8.0), grassClump(xz / 8.0 + 41.3)) - 0.5) * 3.0;
  float pf = (fbm2((xz + warp) / 2.5) + 0.8 * grassClump((xz + warp) / 1.3)) / 1.8;
  float band = 1.0 - smoothstep(0.10, 0.35, abs(pf + bias - 0.70));
  pf += (grassClump((xz + warp) / 0.3) - 0.5) * 0.18 * band;
  return smoothstep(0.55, 0.85, pf + bias) * gain *
    (1.0 - smoothstep(38.0, 50.0, slopeDeg)) *
    (1.0 - smoothstep(40.0, 80.0, viewZ));
}

/* B: the COARSE field - same
 * warp + bias, no 1.3 m octave, band 0.60/0.95. The carpet thinning (CPU
 * twin `mossPatchCoarse`) and the grass-pass stub weight ride this, so the
 * dissolve follows the 2.5 m cushion, never the fractal paint edge (the
 * fine mask can cross its band in ~10 cm - a binary stub outline). */
float mossMaskCoarseAt(vec2 xz, float bias, float slopeDeg, float gain) {
  vec2 warp = (vec2(grassClump(xz / 8.0), grassClump(xz / 8.0 + 41.3)) - 0.5) * 3.0;
  float pf = fbm2((xz + warp) / 2.5);
  return smoothstep(0.6, 0.95, pf + bias) * gain *
    (1.0 - smoothstep(38.0, 50.0, slopeDeg));
}

#endif
