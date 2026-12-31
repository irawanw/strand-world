/* grass/bladeColour.glsl - stage 9: the blade's linear albedo at this vertex.
 *
 * vColour is per vertex, so the root -> tip gradient is free interpolation.
 * Order (each step one function, each reads named config keys):
 *   bladePalette     lush/straw base, two-tone tip, dry tint, wet-hollow darkening
 *   bladeVariation   per-blade + per-clump hue/value, patch-curvature tone
 *   bladeValueRamp   root darkness (per population), carpet root -> soil, tip lift
 *   bladeStrawTips   dry tips on dry ground / stragglers, seed heads
 *   bladeColour      + the ground's macro brightness swing, kind gain, soil pull
 * The palette reads the SAME macro dry/wet + brightness field lib/ground.glsl
 * shades the soil with, so a straw patch of grass sits on a straw patch of
 * ground. Moss uses only the palette, macro swing and soil pull.
 * Debug: `?dbg=52` (grass.frag) shows the straw population (vStraw). */

/* arm `?gNear=1`: straw kill inside the near taper (nearBoost.strawKill). The
 * refs' near band is pure green leaf mass; ours read G/R 1.00 = straw + soil
 * (g7e4 crops) against the refs' 1.24. uNearStraw = 0 OFF (identity); the
 * taper matches uNearBoost (bladeWidth.glsl declares it, same program). */
uniform float uNearStraw;
float nearStrawK(Blade bl) {
  return uNearStraw * (1.0 - smoothstep(uNearBoost.z, uNearBoost.w, bl.d));
}

/** Lush vs straw base. Green blades fade root -> tip to uTipColour (two-tone;
 * straw blades are straw top to bottom), get tinted toward straw by dryness,
 * and darken in wet hollows / on moss exactly like the floor
 * (lib/ground.glsl applies the same mix(1, uMossHollowDark, mask x 2)). */
vec3 bladePalette(Blade bl, float upB) {
  vec3 c = mix(uLushColour, uStrawColour, bl.straw * (1.0 - nearStrawK(bl)));
#ifndef MOSS
  c = mix(c, uTipColour, smoothstep(0.45, 0.9, upB) * (1.0 - bl.straw) * 0.65);
  c = mix(c, uStrawColour, bl.dryT * uDryYellowTint);
  c *= mix(1.0, uMossHollowDark,
      clamp(bl.mossMask * 2.0, 0.0, 1.0) * (1.0 - smoothstep(40.0, 80.0, bl.d)));
#endif
  return c;
}

/** Hue per blade (yellow-green <-> blue-green) with a per-clump swing, +-12 %
 * value, and the patch's own Laplacian: hollows darker blue-green, convex
 * ground lighter yellow, at 8-20 m scale (a patchwork, not one green). */
vec3 bladeVariation(Blade bl, vec3 c) {
  float hue = clamp(bl.fh.w + (hash12(bl.cell + 91.3) - 0.5) * uClumpHue
                    + (grassRotNoise(bl.xz, uPatchVar.x, 47.1) - 0.5) * uPatchVar.w, 0.0, 1.0);
  // uSpread scales both swings (1,1 = today): a sward is a pile of individual
  // leaves, and one green tint with noise on it is what makes a field read as
  // paint. Lightness is centred on 1 so the multiplier cannot brighten the mean.
  // (x - 1) * k + 1 and x * 1 are exact at k = 1, so the off arm is bit-for-bit
  // today's value.
  float light = (0.88 + 0.24 * bl.k.w - 1.0) * uSpread.x + 1.0;
  light *= 1.0 + (grassRotNoise(bl.xz, uPatchVar.x, 11.3) - 0.5) * uPatchVar.y; // plant groups
  light *= 1.0 + (hash12(bl.cell + 19.1) - 0.5) * uClumpLight * bl.isTussock; // each tuft its own tone
  c *= vec3(1.0 + (hue - 0.5) * 0.3 * uSpread.y, 1.0, 1.0 - (hue - 0.5) * 0.4 * uSpread.y) * light;
  c *= mix(
      vec3(0.88, 0.96, 1.12),
      vec3(1.08, 1.06, 0.92),
      clamp(iCurv * uHueCurvGain, -1.0, 1.0) * 0.5 + 0.5
    );
  /* Habitat tone patchwork (docs/G13_HABITAT.md 4 H3): the composition names the
   * patch scale it wants (meadowSlope 12 m), so the sward is light and dark
   * PATCHES rather than one green with noise on it - the gate asks for at least
   * one light/dark boundary inside 10 m. uTonePatchM is 0 in the shipped tuning,
   * which skips this whole term, and the pair is centred on 1 so the mean tone
   * of the field cannot shift. */
  if (uTonePatchM > 0.0) {
    /* Jittered and feathered. Read straight, the lattice is a bilinear field whose
     * gradient vanishes ALONG its own grid lines, so light and dark plateaus meet in
     * STRAIGHT lines and the patches read as rectangles stamped in a grid (the 19:57
     * review). Two moves: warp the coordinate by a slower field of the same noise - a
     * domain warp, which moves the patch CENTRES off the lattice and curves every
     * boundary - then feather the value with a finer field so no edge stays a line.
     * The amounts are grass.ts (uToneWarp); only the hash OFFSETS are consts here,
     * because they pick lattice cells and mean nothing outside this expression. */
    const vec2 WARP_SEED = vec2(2.1, 5.7);
    const vec2 FEATHER_SEED = vec2(1.7, 3.3);
    vec2 tp = bl.xz / uTonePatchM + 7.3;
    tp += (vec2(grassClump(tp * 0.5 + WARP_SEED.x), grassClump(tp * 0.5 + WARP_SEED.y)) - 0.5) * uToneWarp.x;
    float feather = grassClump(tp * uToneWarp.y + FEATHER_SEED.x) - 0.5;
    float tone = clamp(grassClump(tp) + feather * uToneWarp.z, 0.0, 1.0);
    c *= mix(vec3(0.92, 0.95, 1.02), vec3(1.10, 1.05, 0.93), tone);
    /* Where the patch says WARM a dry meadow turns toward straw instead of merely
     * losing lightness - the direction the reference sits in and the composition
     * names how far (toneStrawFrac). Off by default, so the shipped field is its own
     * pixels. */
    /* A MEAN pull, not a modulation: gated on `tone` it averaged out and the frame
     * did not move at all (measured: 0.05 of 255 on the m2 lower half). The
     * composition names how far; the shipped field never gets here. */
    c *= mix(vec3(1.0), uToneStraw, uToneWarp.w);
  }
  return c;
}

/** Every blade shades its own root (floor per population: tussock
 * uTuftRootDark, carpet uCarpetRootDark) and opens to 1 by up 0.7; the carpet's
 * root lifts toward the soil it stands in (no black pins); +10 % at the tip. */
vec3 bladeValueRamp(Blade bl, vec3 c, float up) {
  float rootFloor = mix(uCarpetRootDark, uTuftRootDark, bl.isTussock);
  c *= mix(rootFloor, 1.0, smoothstep(0.0, 0.7, up));
  c = mix(c, bl.soil * 0.9, (1.0 - bl.isTussock) * (1.0 - smoothstep(0.0, 0.3, up)) * 0.45);
  c *= 1.0 + 0.1 * smoothstep(0.8, 1.0, up);
  return c;
}

/** Straw tips: the top 18-32 % of the blade (fh.y picks its start), only on
 * genuinely dry ground (raw field > 0.75..0.95), stragglers, or the blade's
 * height noise. A seed stem darkens toward olive over its last rows. */
vec3 bladeStrawTips(Blade bl, vec3 c, float up) {
  /* The band is uDryTip = (pale fraction, per-blade spread): the shipped
   * (0.25, 0.07) reproduces the old literal 0.68..0.82 exactly, and a
   * composition moves only the pale fraction (docs/G13_HABITAT.md 4 H3). */
  float tipFrom = 1.0 - mix(uDryTip.x - uDryTip.y, uDryTip.x + uDryTip.y, bl.fh.y);
  float tipDry =
      smoothstep(tipFrom, 1.0, up) *
      clamp(0.45 * bl.dryT * smoothstep(0.75, 0.95, bl.dryRaw) + 0.05 * bl.h.z + 0.45 * bl.straggler, 0.0, 1.0);
  float seedTip = bl.isSeed * smoothstep(uSeedTipFrom, uSeedTipFrom + 0.12, up);
  return mix(c, uStrawColour, clamp((tipDry * 0.45 + seedTip * 0.20) * (1.0 - nearStrawK(bl)), 0.0, 1.0));
}

/** The blade's albedo at one vertex, before the form-window blend below.
 * Every `up`-keyed ramp is sampled at THIS vertex's `up`. */
vec3 bladeColourRaw(Blade bl, float up, float upB) {
  vec3 c = bladePalette(bl, upB);
#ifndef MOSS
  c = bladeVariation(bl, c);
  c = bladeValueRamp(bl, c, up);
  c = bladeStrawTips(bl, c, up);
#endif
  c *= 1.0 + uMacro.x * 2.2 * bl.macro.x; // the ground's own brightness swing
  c *= uColourGain;                         // moss runs brighter than the ground
  c *= uTonePull;                  // arm `?gTone=1`: the darker/greener pull (tone.ts)
  return mix(c, bl.soil * uTonePull, uGroundPull); // a fixed share of its own soil (pulled too)
}

/** Stage 9 entry: the final per-vertex albedo (linear).
 *
 * `bl.linT` (bladeFades) straightens the curved tier-0 blade into the far
 * tier's 2-row flat quad over the form window `[0.6 b1, b1]`; bladeVertex.glsl
 * follows it for the SHAPE (q2/q3/q4/bShape -> linear-in-up), but the COLOUR is
 * per vertex, so a 2-row blade samples the root -> tip ramps (palette tip tone,
 * bladeValueRamp root darkening + soil pull, straw tips) LINEARLY while the
 * 7-row curved blade samples them finely. The flat blade reads ~20 % darker
 * mid-blade, so a patch that re-tiers at a rebuild darkens as a straight-edged
 * wedge (docs/G9_SEAMLESS_GRASS.md §1: colour must not depend on a tier).
 *
 * At `linT = 1` the far quad's own colour IS `mix(colourAt0, colourAt1, upB)`:
 * its two vertices (upB 0 and 1) interpolate the ramps linearly, and `mix` is
 * affine so the fragment reproduces it exactly for any row count. Blending the
 * curved colour toward that value makes the swap colourless. Near blades
 * (`linT = 0`) and far flat blades (`linT = 1`) are byte-identical to before;
 * only tier-0 blades inside the fade window change, and only toward what they
 * are about to become. */
vec3 bladeColour(Blade bl, float up, float upB) {
  vec3 c = bladeColourRaw(bl, up, upB);
  if (bl.linT > 0.0) {
    vec3 cRoot = bladeColourRaw(bl, 0.0, 0.0);
    vec3 cTip = bladeColourRaw(bl, 1.0, 1.0);
    c = mix(c, mix(cRoot, cTip, clamp(upB, 0.0, 1.0)), bl.linT);
  }
  /* R2e (planner 02:56): the stone shades the sward at its foot - strongest at the
   * root, gone at the tip, because that is where a low stone actually blocks the
   * sky. `uSkirtShade` 0 (every shipped field) multiplies by exactly 1.0. */
  return c * (1.0 - bladeSkirtShade(bl) * (1.0 - up));
}
