/* ground/groundGrassFloor.glsl - stage 4 of groundShade: the ground UNDER grass.
 *
 * A meadow is mostly gap once blades thin out, and a bare-soil gap makes the
 * field read as sticks on dirt (the Ghost of Tsushima trick: paint the grass
 * colour into the ground). Where the splat rules grow grass (gd), the floor IS
 * the coverage-weighted blade mean at this xz (bladeMeanCol, lib/meadow.glsl,
 * the SAME colours and dry field the blades use), at every distance, which also
 * carries the green past the blade ring so no ring edge shows. Then:
 *   turf   (< 8 m) the gaps are short turf: the turf scan's LUMINANCE (never its
 *          soil-brown chroma) on the floor colour, or procedural ticks with a
 *          hashed per-0.3 m orientation when the pack has no turf slice;
 *   thatch floor (REAL_GROUND, R3 CP3.2) the floor colour is pulled onto the winning
 *          layer's scan and its AO - in a meadow the gap is dead material, not paint;
 *   canopy AO  a dense sward shades its own gaps, gated by the blades' drift
 *          field so a sparse drift cell keeps its sunlight.
 * Debug: `?dbg=33` gd, `?dbg=34` floor colour, `?dbg=35` layer density, `?turf=0`. */

#ifdef REAL_CARDS
/* Declared here, not in groundShell.glsl: lib/ground.glsl includes THIS file first,
 * so one declaration serves both - and a second one in the same program is a GLSL
 * redeclaration. CP2.10 landed the stroke/shell mean on the card atlas mean; FIX.1c
 * made that a dial: `uAerialAlbedo` is what the aerial ground is pulled TO
 * (config/grass/aerial.ts - the atlas mean, the lit TIP rows of the same atlas, or a
 * fixed live-matching colour) and `uAerialAlbedoK` is how hard (0.5 = CP2.10's 0.5). */
uniform vec3 uAerialAlbedo;
uniform float uAerialAlbedoK;
/* R2 FIX.1 (config/grass/air.ts): the aerial fade, 0 at eye level, 1 above 30 m of
 * ground. Real-only, and `?rk=AIR` pins it to 0 on the CPU, so no kill define here. */
uniform float uAir;
#endif

/** Grass share of this pixel: the rule weights x each layer's grass density. */
float groundGrassCover(GroundRules gr) {
  float gd = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++) {
    // ids are floats: round, never truncate (3.9999 -> 3 read the wrong layer)
    gd += gr.weights[i] * uGrassDensityByLayer[int(gr.layerIds[i] + 0.5)];
  }
  return clamp(gd, 0.0, 1.0);
}

/** The floor colour: blade mean for this xz's dryness, with 3 m value noise
 * and the ground's macro brightness swing (no hue drift). */
vec3 groundGrassFloorCol(vec2 xz, vec4 m, float detail) {
  float gapDry = smoothstep(uDryRamp.x, uDryRamp.y, grassClump(xz / uFieldScaleM + 41.0) - 0.62);
  vec3 grassCol = bladeMeanCol(uLushColour, uStrawColour, gapDry);
  // the mean of (0.8 + 0.4*gNoise) is 1.0, so fading its AMPLITUDE to 1.0 cannot
  // shift the colour - only the 3 m mottle goes. Skip gNoise when detail is
  // exactly 0 (past mossUnderFade.y) so the far floor pays no noise (item 3).
  float n = detail > 0.0 ? mix(1.0, 0.8 + 0.4 * gNoise(xz / 3.0), detail) : 1.0;
  grassCol *= n * (1.0 + uMacro.x * 2.2 * m.x);
  return grassCol;
}

/** Near turf texture in the gaps (fades out 4-8 m). */
void groundTurf(GroundIn gi, float gd, vec3 grassCol, inout vec3 albedo, float guFade) {
  vec2 xz = gi.world.xz;
  float turfFade = gd * uTurfOn * guFade * (1.0 - smoothstep(4.0, 8.0, gi.viewZ));
  if (turfFade <= 0.0) return;
  if (uTurfPhoto.w > 0.5) {
    // turf scan luminance / its mean, over a smooth 2 m rotation field
    float ra = gNoise(xz / 2.0) * 6.2831853;
    mat2 rrot = mat2(cos(ra), -sin(ra), sin(ra), cos(ra));
    vec2 tuv = (rrot * xz) / uTurfPhoto.y;
    float lum = dot(texture2D(uMatAlbedo, vec3(tuv, uTurfPhoto.x)).rgb, vec3(0.3, 0.59, 0.11));
    vec3 turfCol = grassCol * (0.55 + 1.0 * lum / uTurfPhoto.z);
    albedo = mix(albedo, turfCol, turfFade * 0.85);
  } else {
    // procedural ticks, ~3.6 cm cells, each 0.3 m cell on its own axis
    vec2 orient = floor(xz / 0.3);
    float ang = hash12(orient + 11.3) * 6.2831853;
    mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 tf = (rot * xz) * 28.0;
    vec2 tcell = floor(tf);
    vec2 hh = hash22(tcell);
    float tx = fract(tf.x + hh.y * 0.5);
    float tick = smoothstep(0.1, 0.32, tx) * (1.0 - smoothstep(0.34, 0.6, tx)) * step(0.55, hh.x);
    vec3 turfCol = grassCol * (0.5 + 0.75 * tick);
    albedo = mix(albedo, turfCol, turfFade * 0.55);
  }
}

/** The lab's softening at the FINAL albedo (R-F2r, planner 11:37), after the
 * skirt and the path's dirt and before the shore paint. The same term inside
 * groundUnderGrass never reached the far hillside - the detail is faded by guFade
 * and the turf term ends at 8 m - which is why F2o moved nothing. A gap becomes a
 * darker shade of the LIVE lush blade colour instead of soil; the grass-cover term
 * leaves bare rock and dirt rows to themselves, and the trail pair (core, edge)
 * leaves the worn strip its dirt. uLabGround is (shade, weight); the live field ships (0,0),
 * an identity, so the live frame is byte-identical (golden terrain 0.000). */
vec3 labSoftenFinal(vec3 col, float cover, vec2 trail) {
  if (uLabGround.y <= 0.0) return col;
  // the whole worn strip is protected - the trodden CORE as much as its edge
  float w = clamp(uLabGround.y * cover * (1.0 - max(trail.x, trail.y)), 0.0, 1.0);
  return mix(col, uLushColour * uLabGround.x, w);
}

/* CP2.5c 3 + RL2.5c-3: the canopy the ground STANDS IN FOR, past the blade range. Past the
 * blades the floor is no longer the thing UNDER a canopy, it IS the canopy seen from above,
 * so it takes the three things a canopy has and a bare floor lacks: the LIGHT (a half-lambert
 * lift through bladeFragLight's own wrap - a lift, never a cut), the HUE the blades render at
 * (the live seam measures as a hue gap, not a light gap: near G/R 1.58 vs far ground 1.22 at
 * c1, luminance only 8 % apart), and the TEXTURE the blades used to carry - one baked fBm tile
 * (render/materials/noiseTex.ts), three independent fields at three scales, because the
 * no-procedural-fragment-noise rule makes the fix a lookup, not a hash stack
 * (ADOPT_PETALWAKE.md section 3 F). Its own function only because groundUnderGrass sits at
 * the fn-length cap; every term is an exact identity inside r0, where cover is 1.
 * NOT a second canopy albedo: groundGrassFloorCol already wears `bladeMeanCol`
 * (lib/meadow.glsl), the coverage-weighted mean of these very blades as rendered, and mixing
 * toward a measured lit crop of the sward ([58.1, 86.4, 36.3] at c1) added their light a
 * second time - +37 % at 20 m, the mirror image of the bug. Values per mode in
 * src/config/grass/standIn.ts; `?tk=STANDIN` compiles all of this out, `?tk=MOTT` only 3. */
void groundStandIn(GroundIn gi, float gd, float cover, inout GroundOut go) {
  float siK = gd * (1.0 - cover);
  if (siK <= 0.0) return;
  float ndl = clamp(dot(gi.meshNormal, uKeyDir), 0.0, 1.0);
  float wrap = (ndl + uStandInLift.y) / (1.0 + uStandInLift.y);
  go.albedo *= 1.0 + uStandInLift.x * siK * wrap;
  go.albedo *= mix(vec3(1.0), uStandInTint, siK);
#ifdef REAL_CARDS
  /* FIX.1 (planner 04:15) / FIX.1c (planner 21:50): from a plane the stand-in IS the
   * crop, so past the fade it wears the AERIAL ALBEDO instead of the floor's own
   * interior - this line is the aerial luminance gate (real/live 0.85-1.05 at
   * aer2b/aer3b/aerDb). FIX.1b measured the atlas mean as the DARK side of that gate,
   * which is why the colour is `uAerialAlbedo` now and not the atlas mean.
   * Before the mottle, so the macro variation still rides on it; weighted by siK,
   * so only ground that stands in for a canopy is pulled; and `uAir` is 0 at eye
   * level, which is what leaves every walking plate byte-identical. */
  go.albedo = mix(go.albedo, uAerialAlbedo, siK * uAir * uAerialAlbedoK);
#endif
#ifndef KILL_MOTT
  /* The factor is a TILE-SPAN factor, not a feature size: uv = world.xz x (f / NOISE_TILE_M),
   * so f 0.55 makes one tile span 465 m (the patchwork the fog has not flattened), 1.7 spans
   * 150 m (the meadow's drift) and 9 spans 28 m - and the tile's own lattice bottoms out at
   * 8 texels, so the finest thing at that factor is ~0.9 m. 0.70 + 0.62 m is a hollow at m 0
   * and a crest at m 1 (the brief's numbers), blended by siK x uStandInMott, so the floor
   * UNDER the blades keeps the 3 m mottle groundGrassFloorCol already paints.
   * The `uStandInMott > 0` test is a COST gate, not a look gate (measured 11-11 13:31, c1
   * ?real=1, ABAB on the deployed preview, GPU `main`): three fetches cost +0.278 ms at
   * mott 1 (4 pairs, spread 0.206), over the brief's 0.2 ms ceiling, and buy +2.4 % band mean
   * and +1 % detail on the one band where ground is visible past the blades. The test is a
   * uniform branch, coherent across the draw, so at mott 0 the fetches never issue and the
   * term is free. The dial is one line in config/grass/standIn.ts.
   * FIX.1 (planner 04:15 step 4): the light variation an aerial view reads has to
   * come from THIS macro mottle, not from a new noise stack - so in real the dial
   * is on but multiplied by `uAir`: at eye level the branch is false and the three
   * fetches still never issue (c1 cost +0), above 30 m of ground they paint the
   * drift-scale patchwork the flat atlas mean would otherwise flatten away. */
  float mottK = uStandInMott;
#ifdef REAL_CARDS
  mottK *= uAir;
#endif
  if (mottK > 0.0) {
    float m = texture(uNoiseTex, gi.world.xz * (0.55 / NOISE_TILE_M)).r * 0.5
            + texture(uNoiseTex, gi.world.xz * (1.70 / NOISE_TILE_M)).b * 0.3
            + texture(uNoiseTex, gi.world.xz * (9.00 / NOISE_TILE_M)).a * 0.2;
    go.albedo *= mix(1.0, 0.70 + 0.62 * m, siK * mottK);
  }
#endif
}

/* R3 CP3.2 - the THATCH FLOOR under the sward (docs/realism/R3_ground.md, real only).
 * `groundGrassFloorCol` paints the coverage-weighted blade MEAN, which is what a closed
 * canopy looks like from above but not what a GAP is: between the blades the eye lands on
 * last year's dead material. CP3.1 put that material in the table (`meadow_thatch`,
 * 101,84,51 sRGB, preference 1.15) and it WINS the splat in exactly those tiles, so the
 * ground's own resolved colour coming in here - before the grass paint overwrites it -
 * already IS that scan's fetch at this pixel, and `ao` is the same blend's AO out of the
 * packed `srao` array: the grain's own cavity depth, which is where the brief's gap-box
 * p2 < 20 comes from rather than from a darkening.
 * Both dials at 0 are the identity; the live program compiles this function and its uniform
 * out (`uFloor`, declared inside the same guard), so the shipped frame is byte-identical.
 * `?rk=GROUND` is the attribution arm - the first term that define has ever owned.
 * Its own function because the caller sits at the fn-length cap, like groundStandIn. */
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
vec3 groundThatchFloor(vec3 floorCol, vec3 resolvedAlb, float resolvedAo, float cover) {
  if (uFloor.x <= 0.0 && uFloor.y <= 0.0) return floorCol; // uniform branch, no cost at 0
  /* RL3.R (user aerial review 11-14): x `cover`. A thatch gap is a hole BETWEEN blades, and
   * past the blade range there are no blades - `cover` is the blades' own distance fade
   * (lib/bladeCover.glsl, the same one CP2.5c's stand-in takes over at). Without it the term
   // painted the whole far meadow with the gap colour and the world flew brown. Both dials
   * fade: `resolvedAo` is the same scan's cavity depth, so it is as far away as the colour. */
  vec3 col = mix(floorCol, resolvedAlb, uFloor.x * cover); // floor -> the winning scan
  col *= mix(1.0, resolvedAo, uFloor.y * cover); // the scan's AO deepens the gaps
  return col;
}
#endif

/** Stage 4 entry. Returns the floor luminance and the canopy AO applied, which
 * the moss paint clamps against (moss may never glow above the meadow).
 * `guFade` is now the DETAIL fade: it scales only the 3 m floor mottle
 * (groundGrassFloorCol), not the colour or the shade. The colour keeps running
 * past mossUnderFade.y so the green does not stop (item 3); the caller no
 * longer skips this stage on guFade. */
/* groundUnderGrass notes (moved out of the body to keep it under the function cap;
 * the program is unchanged):
 * - RL3.R gapK: the GAP term does not use the raw square. `cover` is (r0/d)^2, so it is
 *   down at 0.05 while the blades are still perfectly resolvable - mixing the thatch by it
 *   alone took the near gaps' thatch with the far brown (m1's gap box went to G/R 1.89, the
 *   pre-CP3.2 value). `gapK` is the same fade read as a WINDOW: full thatch wherever the
 *   sward is still drawn at anything above a trace, and the ground's own grass colour
 *   everywhere past the draw range, which is where the user saw brown from the air.
 * - CP1.7 cavity floor: the canopy AO shades the floor by blade share x the drift field, a
 *   smooth field that stays weak wherever the sward is actually closed; the COVER term is
 *   where the sward closes (gd past 0.6) the floor no longer sees the sky, so it takes one
 *   more multiply. 0.6/0.9 is the brief's band: below 0.6 the floor is still a gap you can
 *   see the sky from, so it keeps its light. It multiplies `albedo` only, not the
 *   `groundAo` the moss paint clamps against: moss is a cushion ON the floor, lit from
 *   above, and CP1.7 is about what is UNDER the blades. */
void groundUnderGrass(GroundIn gi, float gd, vec4 m, float thatchW, inout GroundOut go,
                      inout GroundDebug dbg, out float grassColLum, out float groundAo,
                      float guFade) {
  grassColLum = 0.0;
  groundAo = 1.0;
  /* published for the final albedo pass in terrain.frag (the lab's softening,
   * which has to run where the detail fade and the 8 m turf window are gone). */
  go.grassCover = gd;
  if (uGrassGroundTint > 0.0 && !OFFB(2)) {
    vec3 grassCol = groundGrassFloorCol(gi.world.xz, m, guFade);
    /* CP2.5c (docs/realism/R2_grass.md): `cover` is the blades' OWN distance fade
     * (lib/bladeCover.glsl, the formula bladePlace ranks slots by): 1 inside r0, 0 where
     * nothing is drawn. A cavity only exists where there ARE blades, and the canopy
     * stand-in below takes over exactly where they stop being drawn - one fade, so no ring
     * opens at either end. Both modes, one path; the OFF arm pins cover at 1.
     * RL3.R moved it up here: the thatch term below is a GAP term and needs it too. */
#if defined(KILL_STANDIN) || defined(KILL_REAL_STANDIN)
    float cover = 1.0; // `?tk=STANDIN` / `?rk=STANDIN`: CP2.5's ground, pixel for pixel
#else
    float cover = bladeCoverAt(gi.viewZ);
#endif
    // gapK: the cover fade read as a WINDOW (see the header, RL3.R).
    float gapK = smoothstep(0.0, 0.12, cover);
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
    /* CP3.2: the gap is thatch, not paint. `go` still holds the ground's OWN resolved
     * colour and (roughness, AO) - the thatch won the splat here - and the next line
     * overwrites them, so this is the only place the scan is still in hand. */
    grassCol = groundThatchFloor(grassCol, go.albedo, go.sr.g, gapK);
    /* RL3.R (user aerial review 11-14, "grassy area brown (far ground) is wrong"): the
     * meadow_thatch row has the ROLE of grass_ground - it is grass ground that happens to be
     * photographed - so where the blades stop being drawn and the gap stops being visible the
     * layer has to carry the GRASS colour again. `grassCol` is exactly what the live page
     * paints there (the coverage-weighted blade mean), so fading by `thatchW * (1 - cover)`
     * puts the far meadow back green and leaves the near gaps - cover 1 - as thatch.
     * `thatchW` is 0 unless the winning row IS thatch, so scree and forest_litter, which are
     * bare and forest ground and may be brown, are untouched. */
    go.albedo = mix(go.albedo, grassCol, thatchW * (1.0 - gapK));
#endif
    grassColLum = dot(grassCol, vec3(0.2126, 0.7152, 0.0722));
    dbg.grassCol = grassCol * 0.5;
    go.albedo = mix(go.albedo, grassCol, gd * uGrassGroundTint);
    groundTurf(gi, gd, grassCol, go.albedo, guFade);
#if defined(REAL_SWARD) && !defined(KILL_REAL_SWARD)
    // CP1.7: the cavity floor's COVER term (see the header).
    // CP2.5c: x cover - past the blade range there is no cavity to darken (user 09:40:
    // "close the grass is green, where the grass is hidden it shows dark green").
    go.albedo *= mix(1.0, uFloorDark, smoothstep(0.6, 0.9, gd) * cover);
#endif
    // canopy shade only where there are real blades: blade share falls as
    // (r0/d)^2 (~3 % at 40 m), so fade the darkening over uFloorShadeBand, not
    // out to the old mossUnderFadeM. drift (the blades' density field) is read
    // only inside the band, so the far floor pays one grassClump, not two.
    float aoBand = 1.0 - smoothstep(uFloorShadeBand.x, uFloorShadeBand.y, gi.viewZ);
    if (aoBand > 0.0) {
      float drift = mix(uFieldDens.x, uFieldDens.y, grassClump(gi.world.xz / uFieldScaleM));
      // CP2.5c: the canopy AO is the cavity's other term, so it fades with cover too.
      float aoK = clamp(gd * drift * uFloorShadeRamp * aoBand * cover, 0.0, 1.0);
      groundAo = mix(1.0, uCanopyAo * uFloorShadeK, aoK);
      go.albedo *= groundAo;
    }
#ifndef KILL_STANDIN
    // CP2.5c 3 + RL2.5c-3: light, hue and texture for the canopy this ground stands in for.
    // Its own function (the caller is at the fn cap); inside r0 it is an exact identity.
    groundStandIn(gi, gd, cover, go);
#endif
  }
}
