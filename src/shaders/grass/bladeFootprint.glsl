/* grass/bladeFootprint.glsl - RL2.13: the blade's OWN footprint on the screen, and the
 * two fades a blade SMALLER THAN A PIXEL needs.
 *
 * Why: what the user complains about in real mode is not colour, it is texture - "crisp
 * not smooth grass compare with live, really not comfortable in eye even antialiasing and
 * resolution set to max" (docs/realism/R2_FIX.md RL2.13). The instrument is
 * tools/hf_box.py - mean abs 4-neighbour Laplacian / mean grey over a box: at u3crisp live
 * 8.08/28.45 = 0.284, real 19.61/45.42 = 0.432. Two things a blade draws are high
 * frequency BY CONSTRUCTION once the blade is a hairline:
 *   - a Blinn highlight is a function of the NORMAL, and the pixels of a hairline blade
 *     each carry a slightly different one (the rounding `vRound`, the wind, the per-blade
 *     tilt), so the lobe is a per-pixel coin flip;
 *   - the blade's cross-width pattern - the baked strip (midrib, veins, speckle) and the
 *     analytic fold that copies it - is 32 texels across a centimetre of leaf, so one
 *     pixel of a distant blade is an arbitrary phase of it: a coin flip between a lit rib
 *     and a dark vein.
 * A real blade narrower than the eye's resolution reflects its whole width as ONE value:
 * both patterns average out. Fading them with the footprint is not a trick that hides a
 * bug, it is what a minified surface does, and it costs a smoothstep where a mip chain
 * would need a filtered texture.
 *
 * Uniforms (render/grass/grassLight.ts and grassMaterial.ts, values in
 * config/realismGrassFootprint.ts):
 *   uSpecFade  = (px lo, px hi) - below `lo` a lobe is noise, above `hi` the blade owns one;
 *   uStripFade = the strip contrast KEPT per mip level of minification; 0 = the arm off,
 *                and the fetch stays exactly CP2.4's.
 * In: vAcross, the signed across-width coordinate (-1..1) declared by grass.frag.glsl.
 * Out: bladeScreenPx() - the card's projected width in pixels;
 *      bladeLobeFade() - the share of a per-pixel highlight this pixel keeps;
 *      stripDetail(uv) - the share of the baked strip's CONTRAST this pixel keeps.
 * Invariants: every fade returns the LITERAL 1.0 when its arm is not compiled (any live
 *   URL, `?rk=SPEC`, `uStripFade` 0), so the caller's `x * 1.0` folds away and a live program is yesterday's - the live golden stays
 *   0.000. The measure is `fwidth`, not a distance: right at any focal length, any blade
 *   length, and on the near lattice.
 * How to change safely: this is the SAME projected width the hairline rule uses in
 *   grass.frag.glsl - keep it one owner, or a blade is a hairline by one test and
 *   full-width by the other. Widening the lobe window dims the tips of NEAR blades too,
 *   which is CP2.5's p98 gate - re-measure it, not just HF. */
uniform vec2 uSpecFade;  // (px lo, px hi); READ only under REAL_SPEC
uniform float uStripFade; // strip contrast KEPT per mip level; 0 = the arm off
/* The strip's resolution in texels: 256 along the blade, 32 across (bladeStripBake.ts).
 * A definition, not a tunable - it is what a hardware sampler would divide by. */
const vec2 STRIP_PX = vec2(256.0, 32.0);

/** The blade card's projected width in pixels: vAcross runs -1..1 across the card, so
 * 2/fwidth(|vAcross|) is how many pixels it spans. */
float bladeScreenPx() {
  return 2.0 / max(fwidth(abs(vAcross)), 1e-4);
}

/** The share of the STRIP's contrast this pixel keeps - the job a mip chain does, done as a
 * fade to the strip's own mean so the texture needs no filtered copy. `stUv` is the exact
 * coordinate the fetch uses (u along the blade, v across, both 0..1), so `STRIP_PX *
 * fwidth(stUv)` is the strip's texels per screen pixel on each axis; their max is the mip
 * level a hardware sampler would pick, and contrast rides down `uStripFade` per level like
 * a chain that averaged the tile - a mip's box filter IS that mean, which is why the fade
 * targets `uStripMean`. 0 returns 1 without touching the derivatives: the OFF arm costs
 * nothing and `?rk=STRIP` stays a bit-exact A/B. */
float stripDetail(vec2 stUv) {
  if (uStripFade <= 0.0) return 1.0;
  vec2 tex = STRIP_PX * fwidth(stUv);
  float lod = log2(max(max(tex.x, tex.y), 1.0));
  return exp2(-uStripFade * lod);
}

/** The share of a per-pixel highlight (the blade's `uSpecular` Blinn lobe, the CP2.5 tip
 * sheen) that survives here. */
float bladeLobeFade() {
#if defined(REAL_SPEC) && !defined(KILL_REAL_SPEC)
  return smoothstep(uSpecFade.x, uSpecFade.y, bladeScreenPx());
#else
  return 1.0; // live and `?rk=SPEC`: the multiply folds away, byte-identical to before
#endif
}
