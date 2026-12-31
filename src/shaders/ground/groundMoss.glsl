/* ground/groundMoss.glsl - stage 5 of groundShade: moss painted as a ground
 * material (not geometry).
 *
 * Mask: a threshold on patch noise with the site conditions as BIASES
 *   (lib/moss.glsl mossBias + mossMaskAt - the grass pass calls the same pair,
 *   so the blade cull and the paint cannot drift apart). Homes: canopy, wet
 *   ground, rock/gravel, wet hollows; never sand.
 * Paint: Racomitrium grey-green (dry -> wet by moisture), the moss scan's
 *   LUMINANCE as cushion detail (never its chroma), cm shoot tips under 6 m.
 *   Its VALUE is clamped to the darker of the meadow floor and the pixel's own
 *   ground (0.45-1.1x), so a cushion is never a bright decal nor a dark hole:
 *   it differs from the meadow by hue and texture only.
 * Relief: lump + grain noise gradients (to 15 m) and the tips tile gradient
 *   (to 6 m, amp 0.12: steeper tilts go black at a low sun and read as camo).
 * Debug: `?dbg=50` mask, `?mossgl=0` / `?off=1024` switch it off. */

/** Splat weights of the moss homes at this pixel. */
float groundMossBias(GroundRules gr, out float sandW) {
  float rockW = 0.0;
  float grassW = 0.0;
  float forestW = 0.0;
  sandW = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++) {
    int id = int(gr.layerIds[i] + 0.5);
    if (id == int(uMossRock.x) || id == int(uMossRock.y) || id == int(uMossRock.z))
      rockW += gr.weights[i];
    if (id == int(uMossGrass)) grassW += gr.weights[i];
    if (id == int(uMossSand)) sandW += gr.weights[i];
    if (id == int(uMossForest)) forestW += gr.weights[i];
  }
  float wetHollow = grassW * smoothstep(0.6, 0.85, gr.moisture) * smoothstep(0.0, 0.2, -gr.ruleCurv);
  return mossBias(gr.moisture, rockW, wetHollow, grassW, forestW);
}

/** The moss colour before the value clamp: tint, half macro swing, 2 m
 * patchiness, scan luminance detail, cm tips. */
vec3 groundMossColour(GroundIn gi, GroundRules gr, vec4 m, float mossMask, float cmGain) {
  vec2 xz = gi.world.xz;
  vec3 mossCol = groundSrgb(mix(uMossDry, uMossWet, clamp(gr.moisture, 0.0, 1.0)));
  mossCol *= 1.0 + uMacro.x * 1.0 * m.x;
  mossCol *= 0.85 + 0.3 * gNoise(xz / 2.0);
  float lum = 1.0;
  if (uMossPhoto.w > 0.5 && mossMask > 0.15) {
    float ra = gNoise(xz / 3.0 + 57.1) * 6.2831853;
    mat2 rrot = mat2(cos(ra), -sin(ra), sin(ra), cos(ra));
    vec2 muv = (rrot * xz) / uMossPhoto.y;
    lum = dot(texture2D(uMatAlbedo, vec3(muv, uMossPhoto.x)).rgb, vec3(0.3, 0.59, 0.11));
  }
  float detail = mix(1.0, 0.6 + 0.8 * lum / uMossPhoto.z, mossMask);
  if (cmGain > 0.0) {
    float cmTips = texture(uMossTips, xz * uMossTipsInv).r;
    float fuzz = 0.6 * gNoise(xz / 0.015) + 0.4 * gNoise(xz / 0.006);
    mossCol *= mix(1.0, (0.85 + 0.3 * cmTips) * (0.85 + 0.3 * fuzz), cmGain);
  }
  return mossCol * detail;
}

/** Cushion relief: grain (uMoss.w) + lump (uMoss.z) gradients faded by 15 m,
 * plus the tips tile gradient (1 cm step) under 6 m. */
vec2 groundMossTilt(GroundIn gi, float cmGain) {
  vec2 xz = gi.world.xz;
  float el = max(uMoss.w, 0.02) * 0.5;
  float eh = max(uMoss.z, 0.1) * 0.5;
  float gx =
    (gNoise((xz + vec2(el, 0.0)) / uMoss.w) - gNoise((xz - vec2(el, 0.0)) / uMoss.w)) *
      (uMoss.y * 0.3 / (2.0 * el)) +
    (gNoise((xz + vec2(eh, 0.0)) / uMoss.z) - gNoise((xz - vec2(eh, 0.0)) / uMoss.z)) *
      (uMoss.y / (2.0 * eh));
  float gz =
    (gNoise((xz + vec2(0.0, el)) / uMoss.w) - gNoise((xz - vec2(0.0, el)) / uMoss.w)) *
      (uMoss.y * 0.3 / (2.0 * el)) +
    (gNoise((xz + vec2(0.0, eh)) / uMoss.z) - gNoise((xz - vec2(0.0, eh)) / uMoss.z)) *
      (uMoss.y / (2.0 * eh));
  float bumpGain = 1.0 - smoothstep(6.0, 15.0, gi.viewZ);
  gx *= bumpGain;
  gz *= bumpGain;
  if (cmGain > 0.0) {
    float ce = 0.01;
    float cwx = texture(uMossTips, (xz + vec2(ce, 0.0)) * uMossTipsInv).r -
                texture(uMossTips, (xz - vec2(ce, 0.0)) * uMossTipsInv).r;
    float cwz = texture(uMossTips, (xz + vec2(0.0, ce)) * uMossTipsInv).r -
                texture(uMossTips, (xz - vec2(0.0, ce)) * uMossTipsInv).r;
    gx += cwx * (uMoss.y * 0.12 / (2.0 * ce)) * cmGain;
    gz += cwz * (uMoss.y * 0.12 / (2.0 * ce)) * cmGain;
  }
  return vec2(gx, gz);
}

/** Stage 5 entry. grassColLum/groundAo come from groundUnderGrass. */
void groundMoss(GroundIn gi, GroundRules gr, vec4 m, float grassColLum, float groundAo,
                inout GroundOut go, inout GroundDebug dbg, float guFade) {
  if (!(uMoss.x > 0.0 && !OFFB(1024))) return;
  float sandW;
  float bias = groundMossBias(gr, sandW);
  float slopeDeg = degrees(acos(clamp(go.nrm.y, 0.0, 1.0)));
  float mossMask = clamp(mossMaskAt(gi.world.xz, bias, slopeDeg, gi.viewZ, uMoss.x), 0.0, 1.0);
  mossMask *= 1.0 - sandW;
  // The whole paint (darken, colour, rough, tilt) rides this mask, so
  // one multiply fades all of it across uMossUnderFade; past the far end the
  // caller skips the stage before mossMaskAt's noise runs.
  mossMask *= guFade;
  // darken under the mask first (the blades apply the same factor), then paint
  go.albedo *= mix(1.0, uMossHollowDark, clamp(mossMask * 2.0, 0.0, 1.0));
  dbg.moss = mossMask;
  if (mossMask <= 0.01) return;
  float cmGain = 1.0 - smoothstep(2.0, 6.0, gi.viewZ);
  vec3 mossLit = groundMossColour(gi, gr, m, mossMask, cmGain);
  float mossLum = max(1e-4, dot(mossLit, vec3(0.2126, 0.7152, 0.0722)));
  float baseLum = max(1e-4, dot(go.albedo, vec3(0.2126, 0.7152, 0.0722)));
  float refLum = grassColLum > 0.0 ? min(baseLum, grassColLum * groundAo) : baseLum;
  go.albedo = mix(go.albedo, mossLit * clamp(refLum / mossLum, 0.45, 1.1), mossMask);
  go.sr.x = mix(go.sr.x, uMossRough, mossMask);
  vec2 tilt = groundMossTilt(gi, cmGain);
  go.nrm = normalize(mix(go.nrm, normalize(go.nrm + vec3(tilt.x, 0.0, tilt.y)), mossMask));
}
