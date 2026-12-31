/* grass/bladeMoss.glsl - stage 2: how a GRASS blade reacts to the moss under it.
 *
 * The moss mat is painted by the ground shader with lib/moss.glsl; this stage
 * calls the SAME mossBias + mask maths at the blade root, so blades and the
 * painted mat cannot disagree about where moss is.
 * Reads: bl.xz, bl.isTussock, bl.k.w; uField (r = moisture, g = canopy).
 * Writes: bl.stubW   0..1 - inside a cushion a blade is a short upright stub
 *         bl.mossMask 0..1 - the fine paint mask (darkens the blade colour)
 * Returns false for a tussock culled by the mask (thinnest at the cushion core,
 *   none at its frayed edge - grass thins gradually, no hard plate).
 * Never runs for the MOSS kind: its domes ARE the moss.
 * Inputs are world-position only (viewZ = 0, no camera term), so stub state can
 *   never change as the player walks.
 * Cost note: the fine mask needs one more noise octave, and it can only fire
 *   when gfbm + 1.8 * bias > 0.46, so open meadow skips it.
 * How to change safely: any change to the mask maths must be made in
 *   lib/moss.glsl (mossMaskAt) at the same time; this is a hand-inlined copy
 *   that shares the warp + fbm between the coarse and fine fields. */

/** Moss bias at the blade root from the baked field (canopy + moisture). The
 * rock and wet-hollow terms of the ground's bias are absent here; both only
 * shrink the bias, so this cull is at most slightly wider than the mat. */
float bladeMossBias(vec2 xz) {
  vec2 fld = texture(uField, xz * uFieldInv + 0.5).rg;
  // proxies: forest floor = canopied AND damp; hollow = open AND damp
  float open = 1.0 - smoothstep(0.15, 0.45, fld.g);
  return mossBias(fld.r, 0.0,
    open * smoothstep(0.6, 0.85, fld.r),
    open, smoothstep(0.4, 0.8, fld.g) * smoothstep(0.5, 0.8, fld.r));
}

bool bladeMossField(inout Blade bl) {
  /* Single exit: the GLSL->TSL rewrite mis-nests an early `return false` inside
   * the outer `if` and drops the trailing `return true` into the same branch,
   * which culled every non-moss blade on WebGPU. `keep` is identical in both. */
  bool keep = true;
#ifndef MOSS
  float bias = bladeMossBias(bl.xz);
  vec2 warp = (vec2(grassClump(bl.xz / 8.0), grassClump(bl.xz / 8.0 + 41.3)) - 0.5) * 3.0;
  vec2 wp = bl.xz + warp;
  float fbm = (grassClump(wp / 2.5) + 0.5 * grassClump(wp * (2.7 / 2.5) + 13.1)) / 1.5;
  // the stub rides the COARSE cushion field: the fine mask can flip across one
  // 10 cm blade step, the coarse band dissolves the stub ring over ~0.5 m
  bl.stubW = smoothstep(0.1, 0.75, smoothstep(0.6, 0.95, fbm + bias));
  if (fbm + 1.8 * bias > 0.46) {
    float pf = (fbm + 0.8 * grassClump(wp / 1.3)) / 1.8;
    float band = 1.0 - smoothstep(0.10, 0.35, abs(pf + bias - 0.70));
    pf += (grassClump((wp) / 0.3) - 0.5) * 0.18 * band;
    bl.mossMask = smoothstep(0.55, 0.85, pf + bias);
    if (bl.isTussock > 0.5 && bl.k.w < bl.mossMask * 0.85) keep = false;
  }
#endif
  return keep;
}
