/* ground/groundShell.glsl - ground shell (`?gShell=1`, `?gFar=1`): the parallax tuft shell.
 *
 * Purpose: between ~12 and ~80 m a blade field costs geometry faster than the
 *   pixels it can cover. This stage paints the sward on the GROUND instead:
 *   march the eye ray down through a thin layer above the hit point against a
 *   tiled tip-height field (render/grass/shellBake.ts) - parallax occlusion
 *   mapping (Widenka 2005), 6 steps, on the ground plane. Where the ray meets
 *   a tip, paint that tip's colour; where it falls to the floor between tufts,
 *   darken the gap: both together read as volume, at ~6 fetches and no triangles.
 * Inputs: gi.world, the built-in cameraPosition, grass cover `gd` (0..1, from
 *   groundGrassCover), uniforms uShellTex (RG8 tip field) and uShellA
 *   (tile size m, layer height m).
 * Output: go.albedo edited inside the band only; every edge is a smoothstep,
 *   so the shell fades in under the blades and out before the far tint.
 * Invariants: OFF (no G_SHELL define) compiles nothing here - golden is
 *   byte-identical; the march offset is length-clamped so grazing rays on
 *   steep faces cannot sample hundreds of metres away.
 * How to change safely: the band's near edge (uShellNear) must stay >= the blade
 *   field's cut (`?gShell` cuts at 20 m, `?gFar` at far.cutM - grassSystem) minus
 *   the fade width, or the swap shows as a ring. `?gNear` no longer pulls the
 *   band near: a tiled POM carpet under the blades reads copy-paste - ground
 *   paint is the floor's job. Keep STEPS >= 4.
 * RL2 RING FIX (user 06:05, "the first inner circle" on the aer1 fly plate). Both CP2.10
 * atlas-mean pulls below used to be UNCONDITIONAL, so every pixel of ground inside the
 * shell's 12-82 m band wore the clump-card atlas mean - the mean of the CANOPY as seen
 * from above - rather than its own floor colour. At cam aer1 the camera sits 1.7 m over a
 * crest looking down a steep drop, so the band's inner edge lands on a handful of pixels
 * and the boundary of that dark repaint is the disc with a bright rim the user pointed at:
 * luminance 26-39 inside the band against 55-62 for the same ground with `?rk=CARDS`
 * (~2x), while live reads flat there. It is the plate's only REAL_CARDS ground term not
 * already uAir-gated (the floor's own pull is - groundGrassFloor.glsl:121 - and FIX.1
 * established uAir = smoothstep(6,30, camY - groundY) is 0 at eye level). Ruled out by
 * measurement, each inside the 0.9-code dither noise: the card mesh's own shading
 * (grassCard.frag pull 0.6 -> 0.85 = 0.89 mean |dL|), the hand-over ramp width
 * (GRASS_CARDS_REAL fullM 22 -> 34 = 1 code, because the blades a wider ramp hands back
 * are sub-pixel), the shadow cascades, POM, the drift streaks, the mottle, the grass stage.
 * Both pulls now ride `uAir`: from a plane the ground still wears the canopy mean, at eye
 * level it stops doing so - measured at c1 real p2 4.7 -> 6.1, p50 67.1 -> 67.6, the
 * direction FIX.2's floor gate wants. Live never compiles this block (REAL_CARDS). */

#ifdef G_SHELL
uniform sampler2D uShellTex; // RG8: R = tip height (0..1), G = per-tuft colour jitter
#ifdef REAL_CARDS
// uCardAtlasMean (CP2.10) and uAir (FIX.1) are declared in groundGrassFloor.glsl,
// which lib/ground.glsl includes before this file - one declaration serves both.
#endif
uniform vec2 uShellA;        // (tile size m, layer height m) - shellBake.ts
uniform vec2 uShellNear;     // band fade-in (start m, full m) - default (12,16)
uniform vec4 uShellTone;     // `?gTone=1` (config/grass/tone.ts): (gapK, gapTintK, tipK, -);
                             // default (0.55, 0, 1, 0) = today's palette

#ifdef G_UNDER
uniform vec3 uUnder;             // (tip mix, gap mix, range m) - understory.ts
#endif
// `inout` is load-bearing: GLSL passes structs by value, so a plain `GroundOut go`
// parameter silently discarded every paint here (measured: gShell/gUnder/gNear
// plates byte-identical to flags-off; the sibling stages all take `inout`).
void groundShell(GroundIn gi, float cover, inout GroundOut go) {
  float d = distance(gi.world, cameraPosition);
  float band = smoothstep(uShellNear.x, uShellNear.y, d) * (1.0 - smoothstep(70.0, 82.0, d)) * cover;
#ifdef REAL_CARDS
  /* FIX.1 (planner 04:15, the user's aer1 plate): this band is a fixed 70-82 m
   * SPHERE AROUND THE EYE, so seen from a plane it is a hard-edged lighter disc
   * under the camera and its POM strokes are 1-2 px dashes over a dark sward.
   * Above AIR_FADE_V1.farM of ground the shell paints nothing - the ground and its
   * stand-in carry the field. uAir is 0 at eye level, so no walking plate moves. */
  band *= 1.0 - uAir;
#endif
  if (band <= 0.0) return;
#ifdef G_UNDER
  // the understory paints the near band: deep-green tip/gap mix below.
  float under = 1.0 - smoothstep(0.55 * uUnder.z, uUnder.z, d);
#endif
  // Continuous accumulation, not a binary first-hit: the worm-cam streaks
  // (arm bisect gUnder 13.8 vs A 10.8 ms) are the hard hit boundary of the 4-layer march
  // flickering pixel-to-pixel at grazing rays. Each layer now contributes a
  // smoothstep occlusion weight front-to-back, so a boundary covers ~2 px of
  // gradient instead of a 1-px coin flip; cov in {0,1} reproduces the old two
  // branches exactly.
  float cov = 0.0;
  float hitH = 0.0;
  float hitJ = 0.0;
  vec3 vd = gi.world - cameraPosition; // the eye ray, pointing down (vd.y < 0)
  float drop = max(-vd.y, 1e-3);       // metres of fall per metre of ray
  // 4 layers, not 6: POM fetches are the shell's whole fill cost (measured
  // +3.5-5 ms main at the worm cam once the stage actually painted);
  // 4 is the documented floor (header).
  float rem = 1.0;
  for (int k = 0; k < 4; k++) {
    float hf = 1.0 - (float(k) + 0.5) / 4.0; // layer fraction, top down
    vec2 off = vd.xz * ((hf * uShellA.y) / drop); // sample back toward the eye
    off = min(length(off), 3.0 * uShellA.y) * normalize(off + 1e-6); // grazing clamp
    vec2 s = texture(uShellTex, (gi.world.xz + off) / uShellA.x).rg;
    float w = smoothstep(hf - 0.06, hf + 0.06, s.r) * rem;
    cov += w;
    hitH += w * s.r;
    hitJ += w * s.g;
    rem -= w;
  }
  float hitHn = cov > 1e-4 ? hitH / cov : 0.0; // the colour the accumulated hit carries
  float hitJn = cov > 1e-4 ? hitJ / cov : 0.0;
  // a gap is deep sward shade, not dirt; `?gTone` deepens it and tints it green
  vec3 gapc = mix(go.albedo * mix(1.0, uShellTone.x, band), uLushColour * 0.10, band * uShellTone.y);
#ifdef G_UNDER
  gapc = mix(gapc, uLushColour * 0.07, band * under * uUnder.y);
#endif
  vec3 tip = uLushColour * (0.70 + 0.55 * hitJn) * (0.60 + 0.40 * hitHn) * uShellTone.z;
#ifdef REAL_CARDS
  // CP2.10 hand-over brightness, RL2-gated by uAir (header): the stroke mean (0.975 x
  // ~0.89 at the average hit height) normalised to the AERIAL ALBEDO (FIX.1c: it was
  // the card atlas mean); jitter ratios survive.
  tip *= mix(vec3(1.0), uAerialAlbedo / (uLushColour * uShellTone.z * 0.975 * (0.60 + 0.40 * 0.74)), uAir);
#endif
#ifdef G_UNDER
  tip = mix(tip, uLushColour * (0.16 + 0.20 * hitHn), under * uUnder.x);
#endif
  vec3 tipc = mix(go.albedo, tip, band * (0.35 + 0.45 * hitHn));
  go.albedo = mix(gapc, tipc, cov);
#ifdef REAL_CARDS
  // CP2.10: the whole shell composite (gap + tips + floor mix) lands on the aerial
  // albedo (FIX.1c; the atlas mean before it) - the tip law alone left the floor's
  // albedo too bright at h1. RL2 ring fix: uAir-gated. k 0.5 = the CP2.10 weight.
  go.albedo = mix(go.albedo, uAerialAlbedo, uAerialAlbedoK * uAir);
#endif
}
#endif
