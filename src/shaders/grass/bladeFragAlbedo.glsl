/* grass/bladeFragAlbedo.glsl - the blade's own albedo at one pixel: the
 * per-blade palette from the vertex, shaded along the stem and across the
 * width, then wetted. The straw/green choice and the ground pull already
 * happened in the vertex shader: the palette is per blade, and reading the
 * macro field per pixel would make one blade two colours. */

/* CP2.4: the blade strip. Declared HERE because this chunk is the only reader
 * (grass.frag.glsl includes it once); the values come from grassMaterial.ts's
 * stripUniforms(), where uBladeStrip is the shared U object the boot bake fills. */
uniform sampler2D uBladeStrip; // R = luminance gain x 0.5, G = tip mask, B = root mask
uniform vec3 uStripMean; // RL2.13: that strip's box mean (R decoded, G, B) - the fade target
uniform vec4 uStripK;          // (strength, tip-brown darkening, root-yellow gain, spare)
uniform vec3 uTipBrown;        // LINEAR dead-tip colour (grass.strip.tipBrown)
uniform vec3 uRootYellow;      // per-channel gain at the root (grass.strip.rootYellow)
/* RL2.4b: the olive blade tint the user chose (09:40), from tintUniforms(). */
uniform vec3 uTintToward;      // linear per-channel multiplier to mix toward
uniform float uTintK;          // how much of it the blade takes (0 = identity)

/** Root dark, tip lit: the vertical gradient is what makes a field of flat
 * ribbons read as volume instead of as wallpaper. `up` is clamped vUp. */
vec3 bladeFragAlbedo(float up) {
  vec3 albedo = vColour * mix(uRootShade, uTipShade, up);
  /* a face-on card is one flat
   * value across its width. Fold it: albedo *= mix(midrib, edge, |vAcross|) -
   * a lit midrib down darker folded edges, so even a fully face-on blade has
   * a lengthwise spine. The vAcross/vRound normal round (bladeFragLight)
   * lights this albedo band, so the fold reads with the key, not as a decal. */
#ifndef MOSS
  float across = abs(vAcross);
  albedo *= mix(1.0, mix(uMidribGain, uBladeEdge, min(across, 1.0)), uFoldScale);
  /* The crease: the narrow dark core on the axis (bladeCreaseMask), on top of
   * the wide fold ramp above - the ramp gives the shoulders, this gives the
   * line between them, which is what makes a field of ribbons read as leaves. */
  albedo *= 1.0 - uCrease.y * bladeCreaseMask();
#endif
#ifdef MOSS
  albedo = bladeMossGrain(albedo);
#endif
#if defined(REAL_GRASS_STRIP) && !defined(MOSS) && !defined(KILL_REAL_GRASS_STRIP)
  /* CP2.4 R2 (planner dcc129a): the blade's OWN surface, baked once at boot into a
   * 256x32 strip (render/grass/bladeStripBake.ts) - midrib, veins and per-column
   * speckle in R, the browned-tip mask in G, the yellowed-root mask in B. One fetch
   * per pixel, `u` along the blade and `v` across it, so `vAcross` (-1..1 at the
   * fold) maps to the strip's half-width by * 0.5 + 0.5.
   * R is DECODED with * 2.0: an RGBA8 target clamps at 1.0 and the midrib's gain is
   * above 1, so the bake stores gain x 0.5 (STRIP_GAIN_ENCODE). Forget the decode
   * and the whole sward halves in brightness - pinned by bladeStripBake.test.ts.
   * The brown keeps the blade's own value pattern (divided by its own mean, so the
   * tip becomes dead-coloured without erasing the light already on it) and is then
   * darkened: a dead tip reflects less than the living blade it replaces. The root
   * is a per-channel GAIN, not a replacement - yellow at the base is a shift toward
   * red, not a new pigment. All three terms ride uStripK, so ?rk=STRIP (or the OFF
   * arm) collapses them to their identities and the build is bit-for-bit CP2.3.
   * MOSS is excluded: a dome reading a texture shaped like a leaf is a bug, not a
   * look. */
  vec2 stUv = vec2(up, vAcross * 0.5 + 0.5);
  vec4 st = texture2D(uBladeStrip, stUv);
  /* RL2.13: the FOOTPRINT fade of the strip's CONTRAST. On a blade a few pixels wide this
   * one fetch samples an arbitrary phase of a 256x32 pattern no eye can resolve - a speckle
   * of light and dark columns, the "crisp, sparkly" grass (tools/hf_box.py 0.384 vs live
   * 0.284). `stripDetail` (grass/bladeFootprint.glsl) is the mip level that fetch would pick
   * and the pattern rides to the strip's OWN mean as it rises; at detail 1 every line below
   * is bit-for-bit CP2.4.
   * The root mask stays unfaded: a smooth ramp along `up` has no high frequency to alias. */
  float detail = stripDetail(stUv);
  float rib = mix(uStripMean.x, st.r * 2.0, detail);
  float tipMask = mix(uStripMean.y, st.g, detail);
  albedo *= mix(1.0, rib, uStripK.x);
  /* vec3(1.0 / 3.0) is the box mean, a definition, and 1e-3 is a divide guard -
   * neither is a tunable; every number that IS one lives in grass.strip. */
  vec3 brown = uTipBrown * (albedo / max(dot(albedo, vec3(1.0 / 3.0)), 1e-3)) * uStripK.y;
  albedo = mix(albedo, brown, tipMask * uStripK.x);
  albedo = mix(albedo, albedo * uRootYellow, st.b * uStripK.z);
#endif
#if defined(REAL_GRASS_TINT) && !defined(MOSS) && !defined(KILL_REAL_GRASS_TINT)
  /* RL2.4b: the olive hue the user chose 09:40 from the CP2.4b pair (the sward's hue is
   * the user's call - "keep the colour" - and this is that call). One mix toward a
   * warmer colour, then each pixel's own box-mean luminance is put back, so the field
   * cannot brighten or dim: the change is hue only, which is exactly what the refs ask
   * for (near box G/R 1.20-1.40 against our 1.72). MOSS is excluded - the dome is not
   * a blade and its colour is a different decision. vec3(1.0 / 3.0) is a box mean and
   * 1e-3 a divide guard, both definitions, not tunables. */
  albedo = max(albedo, 0.0); // RP3 08:25: the tip-brown above can feed a <=0 channel
  float l0 = dot(albedo, vec3(1.0 / 3.0));
  albedo = mix(albedo, albedo * uTintToward, uTintK);
  albedo *= min(l0 / max(dot(albedo, vec3(1.0 / 3.0)), 1e-3), 1.25); // RP3: cap the ratio
  albedo = min(albedo, vec3(1.0)); // RP3: a ~0 mean was blowing a sub-pixel blade to white/red
#endif
  return wetAlbedo(albedo, vNormal.y);
}
