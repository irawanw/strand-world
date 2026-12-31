/* water/seaTop.glsl - the sea seen from above: the column (refraction,
 * absorption, in-scatter, crest SSS), the reflection (analytic sky + planar
 * mirror), the sun specular, the bubble layer, and the debug views.
 * The caller composites: src = mix(body, refl, F) + spec, then these stages
 * refine src/alpha in order.
 * How to change safely: each term is invisible in the final colour alone - use
 * the uDebug views (?wdbg=) before touching one, and keep every generated
 * colour going through tm() so the composite never mixes encodings. */
#include "water/seaState.glsl"

/** Linear scene depth at screen uv from the refraction target's depth texture.
 * The depth target is rendered at `WATER_V1.refraction.scale` (0.35) with
 * NEAREST filtering because WebGPU depth textures are not linearly filterable;
 * one raw texel fetch upsamples to ~3 screen rows, so `st.thick` (scene depth
 * minus the per-pixel water view depth) and the contact foam threshold sawtooth
 * on screen rows. Reconstruct the same bilinear footprint manually on LINEAR
 * depth (4 taps) before returning metres. */
float seaSceneDepth(vec2 uv) {
  vec2 size = vec2(textureSize(uSceneDepth, 0));
  vec2 stp = clamp(uv, 0.0, 1.0) * size - 0.5;
  vec2 i0 = floor(stp);
  vec2 f = stp - i0;
  vec2 t0 = clamp(i0, vec2(0.0), size - vec2(1.0));
  vec2 t1 = clamp(i0 + vec2(1.0), vec2(0.0), size - vec2(1.0));
  vec2 h = vec2(0.5) / size;
  float d00 = seaLinearDepth(texture2D(uSceneDepth, t0 * h * 2.0 + h).r);
  float d10 = seaLinearDepth(texture2D(uSceneDepth, vec2(t1.x, t0.y) * h * 2.0 + h).r);
  float d01 = seaLinearDepth(texture2D(uSceneDepth, vec2(t0.x, t1.y) * h * 2.0 + h).r);
  float d11 = seaLinearDepth(texture2D(uSceneDepth, t1 * h * 2.0 + h).r);
  return mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
}

/** The bed seen through the surface: the refraction pass sample with the
 * down-slope push, or the CPU depth field when the pass did not draw. Writes
 * thick (metres) and refracted (tone-mapped). */
void seaRefraction(inout SeaState st) {
  // Without the pass (quality flag off, or no water in range) the CPU depth field
  // still knows how much water is here, and the body stands in for the bed.
  // uRefractOn is a weight: it fades the pass in over this, never a switch.
  float thick0 = max(st.depthBelow, 0.0) / st.viewCos;
  vec3 bed0 = tm(uWaterDeep * (st.ambient * 2.0 + st.sun * (0.15 * max(uKeyDir.y, 0.0))));
  st.thick = thick0;
  st.refracted = bed0;
  if (uRefractOn > 0.0 && seaCutBit(8.0) < 0.5) {
    float waterDepth = vViewDepth;
    float sceneDepth = seaSceneDepth(st.uv);
    st.thick = max(sceneDepth - waterDepth, 0.0) / st.viewCos;
    vec2 ruv = st.uv + st.nS * uSurface.y * clamp(st.thick * 0.25, 0.0, 1.0) / max(waterDepth * 0.02, 1.0);
    float rDepth = seaSceneDepth(ruv);
    // The offset landed on something IN FRONT of the water (a rock, a pier
    // pile): fall back towards no offset, smoothly, so object edges do not get
    // a hard white outline.
    float keep = smoothstep(waterDepth - 0.3, waterDepth + 0.3, rDepth);
    ruv = mix(st.uv, ruv, keep);
    st.thick = mix(st.thick, max(rDepth - waterDepth, 0.0) / st.viewCos, keep);
    st.thick = mix(thick0, st.thick, uRefractOn);
    st.refracted = mix(bed0, texture2D(uSceneColor, ruv).rgb, uRefractOn);
  }
}

/** Beer-Lambert absorption of the column, its in-scatter, and the Atlas-style
 * sub-surface glow on the thin crests and the breaking lip. */
void seaBody(inout SeaState st) {
  st.T = exp(-uAbsorption * st.thick);
  // In-scatter of the column (sun + sky), then SSS on the crests: k1 fires when
  // the sun is BEHIND the crest and the eye looks into it, k2 lifts every crest
  // toward the eye, and the third term is the ordinary forward scatter.
  vec3 inscatter = tm(uScatterColor * (st.ambient + st.sun * (0.3 + 0.7 * st.shade) * max(uKeyDir.y, 0.0)));
  float crestH = max(vWorld.y - uSeaLevel, 0.0);
  float backlit = pow(clamp(dot(uKeyDir, -st.V), 0.0, 1.0), 4.0);
  float k1 = uSSS.x * crestH * backlit * pow(0.5 - 0.5 * st.NoL, 3.0);
  float k2 = uSSS.y * pow(st.NoV, 2.0);
  vec3 sssLinear = (k1 + k2) * uScatterColor * st.sun + uSSS.z * max(st.NoL, 0.0) * uScatterColor * st.sun;
  // A thin breaking lip is about a metre of water with the sun behind it: it
  // glows turquoise, strongest looking into the sun.
  sssLinear += st.shore.lip * st.sun * exp(-uAbsorption * 2.0) * 0.06 * (0.3 + 2.5 * pow(clamp(dot(uKeyDir, -st.V), 0.0, 1.0), 3.0));
  vec3 sss = tm(sssLinear);
  st.body = st.refracted * st.T + (inscatter + sss) * (1.0 - st.T);
}

/** Fresnel, the analytic sky reflection blurred by roughness, and the planar
 * mirror composited over it where the pass drew something. */
void seaReflection(inout SeaState st) {
  // Fresnel with the roughness-aware F90 (Lagarde & Dubois 2016): a perfect
  // mirror reflects everything at grazing, a rough one does not.
  float f90 = max(1.0 - 0.7 * sqrt(st.rough), uFresnel0);
  st.F = uFresnel0 + (f90 - uFresnel0) * pow(1.0 - st.NoV, 5.0);
  // The SAME analytic sky the dome draws and the terrain fogs into, blurred
  // toward the sky integral by roughness (our stand-in for the reference's
  // mip-blurred sky cube).
  vec3 R = reflect(-st.V, st.n);
  R.y = abs(R.y);
  st.refl = seaCutBit(1.0) > 0.5
    ? uScatterColor
    : cloudOverSky(skyRadiance(R, uSunDir), R, vWorld, uSunDir, uWindDir * uWindSpeed, uTime);
  st.refl = tm(mix(st.refl, st.ambient, clamp(st.rough * uRoughSkyMix, 0.0, 1.0)));
  st.planar = vec4(0.0); // hoisted for debug view 15 (NaN/Inf hunt in the target)
  if (uReflOn > 0.0 && seaCutBit(16.0) < 0.5) {
    // The target is premultiplied (it clears to alpha 0), so a mip-blurred tap
    // fades toward the sky rather than toward black. Level 0 only: mips read
    // black on ANGLE-GL.
    vec4 pc = uReflMatrix * vec4(vWorld.x, uSeaLevel, vWorld.z, 1.0);
    vec2 puv = pc.xy / pc.w + st.nS * uSurface.z / max(1.0, vViewDepth * 0.01);
    // WebGPU render targets put row 0 at the TOP (GL at the bottom); the tex
    // matrix maps clip y into GL's [0,1], so the mirror must be y-flipped on
    // WebGPU only. `uReflFlipV` is a backend constant, never a GUI knob.
    puv.y = mix(puv.y, 1.0 - puv.y, uReflFlipV);
    st.planar = textureLod(uReflection, puv, 0.0) * uReflOn; // premultiplied: a weight fades it to sky
    st.refl = st.refl * (1.0 - st.planar.a) + st.planar.rgb;
  }
}

/** Sun specular: GGX with a Smith visibility term and an alpha floor, so the
 * sun behaves as a small area light, plus the glitter where the pixel runs out
 * of facets. Writes Hv for the foam layer. */
void seaSpecular(inout SeaState st) {
  float aS = max(st.rough, 0.015);
  float aS2 = aS * aS;
  st.Hv = normalize(st.V + uKeyDir);
  float NoH = max(dot(st.n, st.Hv), 0.0);
  float nl = max(st.NoL, 0.0);
  float VoH = max(dot(st.V, st.Hv), 0.0);
  float dd = NoH * NoH * (aS2 - 1.0) + 1.0;
  float D = aS2 / (PI * dd * dd);
  float vis = 0.5 / (nl * sqrt(st.NoV * st.NoV * (1.0 - aS2) + aS2) + st.NoV * sqrt(nl * nl * (1.0 - aS2) + aS2) + 1e-5);
  float Fs = uFresnel0 + (1.0 - uFresnel0) * pow(1.0 - VoH, 5.0);
  st.spec = st.sun * (PI * D * vis * Fs * nl);
  // Glitter: where the pixel holds fewer than a few sun-facing facets, the lobe
  // breaks into points (lib/glint.glsl). Gated on the lobe being visible at all,
  // so the 99 % of the sea away from the sun path never runs the loop.
  // st.pxM: the pixel footprint, taken in seaWaves() in uniform control flow.
  if (uGlint > 0.0 && seaCutBit(2.0) < 0.5 && dot(st.spec, vec3(1.0)) > 0.02) {
    // Cells stretched along the view: pxM is the pixel's LONG (into-the-distance)
    // side, so square cells of that size were one pixel tall and many wide at a
    // grazing view - every glint drew as a horizontal tan dash. In view-aligned
    // coordinates with the across axis scaled by pxM / pxMin a cell covers about
    // one pixel both ways; D scales by the cell's true world area.
    vec2 along = normalize(st.V.xz + vec2(1e-5, 0.0));
    float an = clamp(st.pxM / st.pxMin, 1.0, 64.0);
    vec2 gq = vec2(dot(st.p, vec2(-along.y, along.x)) * an, dot(st.p, along));
    st.spec *= glintScale(
      gq,
      uTime,
      D / an,
      NoH,
      VoH,
      st.pxM,
      st.dist,
      uGlint
    );
  }
  st.spec = tm(min(st.spec, vec3(uSpecClamp)));
}

/** The bubble layer: crest foam plus the shoreline contact band, through the
 * shared foam chunk. Mixes into src and pushes alpha. */
void seaFoamLayer(inout SeaState st) {
  if (seaCutBit(4.0) > 0.5) { /* stage cost arm: foam off, nothing written */ }
  else {
  // Contact foam: where the column is thinner than the band AND the bed is close
  // enough that this is a shoreline, not a floating prop (the reference's
  // comment; around a hull a contact term would draw a white frill).
  float contact = (1.0 - smoothstep(0.0, uFoam.z, st.thick * st.viewCos)) * smoothstep(6.0, 2.0, st.depthBelow);
  FoamField ff;
  ff.cover = max(st.foamCrest, contact * 0.9);
  ff.shore = clamp(st.shore.foam, 0.0, 1.0);
  ff.residual = st.shore.residual;
  ff.flowVel = st.shore.dir * st.shore.wave0.z / max(st.shore.wave0.y, 1e-3);
  ff.drift = st.shore.dir * 2.8;
  // Pixel footprint in metres with the grazing stretch (/|V.y|): the far surf
  // at a shallow view angle covers metres per pixel and aliases into dashes.
  float footM = vViewDepth * 2.0 * uTanHalfFov / uResolution.y /
    max(abs(normalize(vWorld - cameraPosition).y), 0.05);
  const float FOAM_LINE_WIDTH_M = 1.5; // whitewater crest strip width
  float bandMask = smoothstep(0.05, 0.55, st.shore.breaking0 + 0.2 * st.shore.residual);
  st.fm = foamLayer(
    uFoamTex,
    vWorld,
    st.n,
    st.V,
    st.Hv,
    uKeyDir,
    st.sun,
    st.ambient,
    uFoam,
    uFoamTint,
    uTime,
    ff,
    footM,
    FOAM_LINE_WIDTH_M,
    bandMask
  );
    if (st.fm.w > 0.0) {
      st.src = mix(st.src, tm(st.fm.rgb), st.fm.w);
      st.alpha = max(st.alpha, st.fm.w);
    }
  }
}

/** The ?wdbg= views: each names one term of the composite, so a term can be
 * judged before it is blended away. 1-10 show values; 11-15 paint magenta where
 * that stage's inputs are non-finite (the static hunt's per-stage guards). */
void seaDebug(inout SeaState st) {
  if (uDebug == 1.0) st.src = st.n * 0.5 + 0.5;
  else if (uDebug == 2.0) st.src = st.spec;
  else if (uDebug == 3.0) st.src = vec3(st.foamCrest, st.fm.w, clamp(st.shore.foam, 0.0, 1.0));
  else if (uDebug == 4.0) st.src = vec3(st.rough, sqrt(st.geoVar) * 5.0, sqrt(st.variance) * 5.0);
  else if (uDebug == 5.0) st.src = vec3(st.F);
  else if (uDebug == 6.0) st.src = st.body;
  else if (uDebug == 7.0) st.src = st.refl;
  else if (uDebug == 8.0) st.src = st.refracted; // the raw refraction sample: bed, not composite
  else if (uDebug == 9.0) st.src = vec3(st.thick * 0.25); // water column thickness, 4 m -> mid grey
  else if (uDebug == 10.0) st.src = st.T; // Beer-Lambert transmission of that column
  // Magenta = this stage is non-finite, dark grey = finite. 11 the cascade slope
  // samples and the summed gradient, 12 the normal and the view ray, 13 the foam
  // Jacobian, 14 the depth/shore path (depth map, shore map, cascadeDamp,
  // breaker trains). Shoot cams at each view: the FIRST one that turns magenta
  // is the source of the static.
  else if (uDebug == 11.0)
    st.src = (nf4(st.s0) || nf4(st.s1) || nf4(st.s2) || nf4(st.s3) || nf2(st.grad)) ? vec3(1.0, 0.0, 1.0) : vec3(0.08);
  else if (uDebug == 12.0) st.src = (nf3(st.n) || nf3(st.V)) ? vec3(1.0, 0.0, 1.0) : vec3(0.08);
  else if (uDebug == 13.0)
    st.src = (nf3(st.j) || nf1(st.jac) || nf1(st.foamCrest)) ? vec3(1.0, 0.0, 1.0) : vec3(0.08);
  else if (uDebug == 14.0)
    st.src = (nf4(st.sh) || nf1(st.depthBelow) || nf3(st.damp) || nf3(st.shore.disp) || nf2(st.shore.slope) || nf1(st.shore.foam))
      ? vec3(1.0, 0.0, 1.0)
      : vec3(0.08);
  // The PLANAR tap itself. Magenta = the mirrored pass wrote a non-finite texel
  // here (HalfFloat target: an HDR value over 65504 reads Inf, and
  // generateMipmap then smears it over the mip chain the far water taps).
  // Otherwise the raw planar colour, clamped so a blown texel is white, not
  // invisible.
  else if (uDebug == 15.0) st.src = nf4(st.planar) ? vec3(1.0, 0.0, 1.0) : clamp(st.planar.rgb, 0.0, 4.0);
  if (uDebug > 0.0) st.alpha = 1.0;
}
