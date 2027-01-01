// clouds.glsl - the two cloud layers: a high sheet at uCloudGeom.x and a
// low bank at uCloudLow.x, both read from the baked tiling field of
// world/cloudNoise.ts.
// Purpose: put clouds inside the sky FUNCTION, so the dome, the sea's mirror and
// the terrain's fog colour all show the same weather from one implementation -
// the same trick that made the horizon continuous in (fog = skyRadiance of
// the view ray, evaluated per pixel). The low bank is what lets a walk up a hill
// end INSIDE cloud: it sits at the height the terrain reaches, so the player
// walks into it instead of under it.
// Inputs (arguments): `sky` the radiance the caller already computed, the view
// ray `dir`, the eye `camPos` (three.js' built-in cameraPosition), the
// ASTRONOMICAL sun `sunDir`, the wind velocity in m/s `wind`
// (uWindDir * uWindSpeed,) and `time` in seconds.
// Outputs: cloudOverSky() returns the sky with both layers composited over it,
// the high sheet first; a cloudless ray (dir.y under the horizon, cover 0,
// transparent texel) comes back untouched. cloudOverSkyMean() is the same
// composite for the FOG colour, with both layers read at the field's coarsest
// band and a pinned mip (CLOUD_MEAN_*) so it carries the cloud COVER, not the
// cloud texture (RL2.11d). cloudShadowAt() returns the shade 0..1 the HIGH sheet
// casts on the ground (the bank is too thin and too broken
// to shade anything you would notice).
// Model: ray/plane intersection at each layer's base; UV = (hitXZ + wind * time)
// / tile, so the field drifts downwind at the mean speed exactly like the sea's
// ripples; cover = smoothstep(1-cover, 1-cover+softness, field). Self-shadow is
// two taps of the same texture walked UP the sun through the layer thickness, so
// a low sun gives a long shadow through the sheet (dark side, bright top)
// instead of uniform grey; the silver lining is Henyey-Greenstein
// (skyHgPhase, lib/sky.glsl) normalized to ~1 at a right angle and capped at 4x.
// Inside a layer (base <= camPos.y < base + thickness) there is no plane to hit,
// so cloudInside() reads the field twice along the view and turns it into an
// optical depth for the slant path: a white horizon and a broken zenith, for two
// fetches instead of the dozen a volume march would cost for a state the player
// passes through in seconds.
// Band LOD: the field's four channels are different scales (R coarse ... B fine),
// so the shader picks one from the pixel's footprint on the sheet - fwidth of the
// UV - and cross-fades between neighbours. NEARBY a pixel really does see one
// small cloud and reads the fine band; far away one pixel averages kilometres and
// reads the coarse band, which is what stops the horizon from shimmering.
// Mipmaps cover the near end.
// Anti-repeat (macro read): every layer lookup first reads the same field once
// more at uCloudMacro.x of the tile, rotated CLOUD_MACRO_ROT, and uses it to
// domain-warp the uv (G/A channels, uCloudMacro.y tiles) and to raise or lower
// the local cover (R channel, uCloudMacro.z). The tile lattice and the rotated
// macro lattice are incommensurate, so no two repeats of a blob come out the
// same shape or the same cover - that is what stops the sky reading as one
// 6 km stamp copy-pasted to the horizon. One extra fetch per layer per pixel
// (the shading taps reuse it).
// Uniforms (declared here, like lib/sky.glsl, so any pass that includes this
// chunk gets the live values from shared/uniforms.ts and cannot hold a stale
// copy): uCloudTex RGBA8 field, uCloudShape (cover, density, edge softness,
// haze distance m), uCloudGeom (sheet Y m, thickness m, tile size m,
// Henyey-Greenstein g), uCloudLow (bank base Y m, thickness m, cover, density),
// uCloudLit / uCloudAmbient linear radiance of the key light and of the sky at
// the sheet (light.ts owns both, so night clouds are moonlit by construction),
// uCloudShadow the ground-shadow strength 0..1.
// Constants: CLOUD_TEXELS must equal CLOUD_V1.textureSize (GLSL cannot import
// TS); CLOUD_PHASE_REF is skyHgPhase(0, 0.7), so `phase` is ~1 side-lit. The bank
// tiles at CLOUD_LOW_TILE of the sheet's tile size and is offset by CLOUD_LOW_UV,
// so the two layers are different weather, not one field at two scales.
// How to change safely: include lib/sky.glsl BEFORE this chunk (cloudOverSky
// calls skyHgPhase). The ground tap in terrain.frag goes through cloudShadowAt
// so the ground and the sky agree about where the clouds are; if you change the
// uv math of the HIGH layer, change shadowAtEye() in render/clouds/cloudSystem.ts
// and the bank coverage bankAtEye() there (the CPU twins that feed
// params.cloudShadow / params.cloudBank + the fog boost), then re-run `npm run
// shots`.

uniform sampler2D uCloudTex;
/** Cloud Lab volumetric layer (lab/cloudLabSystem.ts): rgb premultiplied cloud
 * radiance, a transmittance, upper-hemisphere equirect in world direction.
 * uCloudLabOn 0 keeps the sheet path above; 1 uses this layer for sky, sea and fog. */
uniform sampler2D uCloudLabTex;
uniform float uCloudLabOn;
uniform vec4 uCloudShape;
uniform vec4 uCloudGeom;
uniform vec4 uCloudLow;
uniform vec3 uCloudLit;
uniform vec3 uCloudAmbient;
uniform float uCloudShadow;
uniform vec3 uCloudMacro;
/** RL2.11d: 1 = the fog colour reads the sheet's low-pass MEAN (default), 0 = the
 * full sheet (the pre-RL2.11d plate, `fog.cloudInFog = 'full'` / `?tk=FOGCLOUD`).
 * Read by cloudOverSkyMean only - the sky dome and the sea never see it. */
uniform float uFogCloudMean;

const float CLOUD_TEXELS = 256.0;
const float CLOUD_MIN_DIR_Y = 0.02; // rays flatter than this never reach a layer
const float CLOUD_PHASE_REF = 0.1113; // skyHgPhase(0, 0.7)
const float CLOUD_PHASE_MAX = 4.0; // cap on the forward-scatter lobe
const float CLOUD_LOW_TILE = 0.4; // bank tile = 40% of the sheet's
const vec2 CLOUD_LOW_UV = vec2(0.37, 0.61); // decorrelate the two layers
const float CLOUD_LOW_HAZE = 0.35; // the bank is nearer, so it hazes slower
const vec2 CLOUD_MACRO_ROT = vec2(0.8253356, 0.5646425); // cos, sin of 0.6 rad
const vec2 CLOUD_MACRO_UV = vec2(0.19, 0.73); // keep the macro read off the tile's origin

/** RL2.11d (planner 00:34): the fetch level + band the FOG colour uses.
 * CLOUD_MEAN_MIP reads the sheet at 1/16 of its resolution (16x16 cells per tile,
 * ~375 m at a 6 km tile) and CLOUD_MEAN_LOD is the field's coarsest band, so the
 * fetch is a low-pass MEAN of the cover - which is all the fog colour may carry.
 * Why it is needed: `fogDir` in lib/atmosFog.glsl is nearly horizontal for every
 * far-ground pixel, so the sheet hit lands tens of km out and that ray's footprint
 * is extremely anisotropic; the hardware picks the mip from the MINOR axis, the
 * major axis aliases, and the 256-texel lattice arrives as one dot per pixel (the
 * c1 "dotted square", RL2.11c: 81 % of it owned by tk=FOG). A pinned level has no
 * derivative to get wrong, so the fog keeps the cloud COVER and loses the texture.
 * -1 for either value means "the normal path": derivative mip, derivative band. */
const float CLOUD_MEAN_MIP = 4.0;
const float CLOUD_MEAN_LOD = 0.0;
const float CLOUD_AUTO_MIP = -1.0; // the normal path: derivative mip
const float CLOUD_AUTO_LOD = -1.0; // ... and derivative band + derivative band

/** One field fetch: `mip` < 0 lets the hardware derive the level from the pixel's
 * footprint (the normal path: mipmapped + anisotropic); a pinned level is what
 * turns the fetch into a MEAN instead of a texel. */
vec4 cloudFetch(vec2 uv, float mip) {
  return mip < 0.0 ? texture2D(uCloudTex, uv) : textureLod(uCloudTex, uv, mip);
}

/** Blend the field's scale bands (R coarse, G medium, B fine) at `lod` 0..2,
 * cross-fading so the LOD switch is invisible. */
float cloudBand(vec4 b, float lod) {
  float l = clamp(lod, 0.0, 2.0);
  float w0 = exp(-l * l * 1.5);
  float w1 = exp(-(l - 1.0) * (l - 1.0) * 1.5);
  float w2 = exp(-(l - 2.0) * (l - 2.0) * 1.5);
  return (b.r * w0 + b.g * w1 + b.b * w2) / (w0 + w1 + w2);
}

/** Cloud cover 0..1 (already x `density`) at a UV in TILE units - one unit is
 * one tile of the field, which is what RepeatWrapping wants. Channel A
 * modulates the shape so a shadow does not exactly copy the blob that cast it.
 * `mip` pins the fetch level (see cloudFetch; -1 = the derivative path). */
float cloudDensityAt(vec2 uv, float lod, float cover, float density, float mip) {
  if (cover <= 0.0) return 0.0;
  vec4 b = cloudFetch(uv, mip);
  float n = cloudBand(b, lod) * (0.75 + 0.5 * b.a);
  return smoothstep(1.0 - cover, 1.0 - cover + uCloudShape.z, n) * density;
}

/** The macro weather read at tile uv: xy = warp offset in tile units, z = the
 * cover variation in -0.5..0.5 (feed it to cloudMacroCover). CPU twin:
 * macroAt() in render/clouds/cloudSystem.ts. */
vec3 cloudMacro(vec2 uv, float mip) {
  vec2 r = vec2(
    CLOUD_MACRO_ROT.x * uv.x - CLOUD_MACRO_ROT.y * uv.y,
    CLOUD_MACRO_ROT.y * uv.x + CLOUD_MACRO_ROT.x * uv.y
  ) * uCloudMacro.x + CLOUD_MACRO_UV;
  vec4 m = cloudFetch(r, mip);
  return vec3((m.g - 0.5) * uCloudMacro.y, (m.a - 0.5) * uCloudMacro.y, m.r - 0.5);
}

/** Local cover: `cover` moved by the macro read, faded out at 0 and 1 so a
 * clear sky stays clear and an overcast one stays shut. */
float cloudMacroCover(float cover, float m) {
  float room = min(1.0, 4.0 * cover * (1.0 - cover));
  return clamp(cover + m * uCloudMacro.z * room, 0.0, 1.0);
}

/** cloudDensityAt with the macro read applied at the same uv. */
float cloudDensityMacro(vec2 uv, float lod, float cover, float density, float mip) {
  vec3 m = cloudMacro(uv, mip);
  return cloudDensityAt(uv + m.xy, lod, cloudMacroCover(cover, m.z), density, mip);
}

/** Screen-space LOD of a layer: the metres one pixel covers, in bands.
 * CLOUD_LOD_TOP is the band a pixel the size of one texel gets. It is 1, not 2,
 * on purpose: the fine band's features are tile/16 (~375 m), which is detail,
 * not weather, and every sky view we shoot resolves less than a texel per pixel
 * at the layer - so pinning the top at 2 filled the sky with scattered puffs.
 * The fine band still blends in (its weight at lod 1 is exp(-1.5)) and is what
 * an eye INSIDE the layer reads, where the detail is real. */
const float CLOUD_LOD_TOP = 1.0;

float cloudLod(vec2 uv, float tileM) {
  float footM = length(fwidth(uv)) * tileM;
  float texelM = tileM / CLOUD_TEXELS;
  return clamp(CLOUD_LOD_TOP - log2(max(footM, texelM) / texelM) * 0.5, 0.0, 2.0);
}

/** Walk two taps up the sun through a layer of `thicknessM` and return how much
 * cloud is in the way (0..1, x density). Shared by the layer's own terminator and
 * by the shadow it casts on the ground, so the two always line up. */
float cloudThrough(
  vec2 uv,
  vec3 sunDir,
  float lod,
  float tileM,
  float thicknessM,
  float cover,
  float density,
  float mip
) {
  float stepM = thicknessM / max(sunDir.y, 0.05); // low sun -> long path
  vec2 stepUv = sunDir.xz * (stepM / tileM);
  float s = cloudDensityAt(uv + stepUv * 0.5, lod, cover, density, mip);
  s += cloudDensityAt(uv + stepUv, lod, cover, density, mip);
  return clamp(s * 0.5, 0.0, 1.0);
}

/** The shade 0..1 the HIGH sheet casts on the ground at world XZ. A valley in
 * shadow is a valley under a cloud, at the same moment, with the same drift. */
float cloudShadowAt(vec2 groundXZ, vec3 sunDir, vec2 wind, float time) {
  if (uCloudShape.x <= 0.0 || sunDir.y <= CLOUD_MIN_DIR_Y) return 0.0;
  vec2 uv = (groundXZ + wind * time) / uCloudGeom.z;
  vec3 m = cloudMacro(uv, CLOUD_AUTO_MIP);
  // a whole valley is a coarse footprint whatever one pixel does, so lod 0
  float through = cloudThrough(
    uv + m.xy,
    sunDir,
    0.0,
    uCloudGeom.z,
    uCloudGeom.y,
    cloudMacroCover(uCloudShape.x, m.z),
    uCloudShape.y,
    CLOUD_AUTO_MIP
  );
  return through * uCloudShadow;
}

/** The view from INSIDE a layer: there is no plane to intersect, the cloud is
 * all around us. Two samples along the ray between the eye and the layer's top
 * give the coverage, which then becomes an optical depth for the whole slant
 * path (coverage x opacity / dir.y): straight up that is one layer thickness, so
 * the zenith stays open where the field is thin, while a ray at 2 deg elevation
 * crosses fifty times as much cloud and goes white. That gradient - white
 * horizon, broken zenith - is what makes "walking through cloud" read as weather
 * instead of a grey card, and it costs two fetches instead of a march.
 * Lighting is diffuse: the sky all round plus a little key diffusing through. */
/** One layer's geometry and weather, bundled so cloudInside/cloudLayer and the
 * caller do not repeat eleven parameters. */
struct CloudLayer {
  float baseY;
  float thicknessM;
  float tileM;
  vec2 uvBias;
  float cover;
  float density;
  /** Pinned fetch level (cloudFetch); CLOUD_AUTO_MIP = the derivative path. */
  float mip;
  /** Pinned band lod; negative = cloudLod(). */
  float lodPin;
};

/** The view from INSIDE a layer: there is no plane to intersect, the cloud is
 * all around us. Two samples along the ray between the eye and the layer's top
 * give the coverage, which then becomes an optical depth for the whole slant
 * path (coverage x opacity / dir.y): straight up that is one layer thickness, so
 * the zenith stays open where the field is thin, while a ray at 2 deg elevation
 * crosses fifty times as much cloud and goes white. That gradient - white
 * horizon, broken zenith - is what makes "walking through cloud" read as weather
 * instead of a grey card, and it costs two fetches instead of a march.
 * Lighting is diffuse: the sky all round plus a little key diffusing through. */
vec3 cloudInside(vec3 sky, vec3 dir, vec3 camPos, vec2 wind, float time, CloudLayer L) {
  float tTop = (L.baseY + L.thicknessM - camPos.y) / max(dir.y, 1e-4);
  vec2 uvA = ((camPos.xz + dir.xz * (tTop / 3.0)) + wind * time) / L.tileM + L.uvBias;
  vec2 uvB = ((camPos.xz + dir.xz * (2.0 * tTop / 3.0)) + wind * time) / L.tileM + L.uvBias;
  // lod 2: inside the layer the fine band's cells are the real size of what is
  // next to you, so this is the one place where that band earns its fetches -
  // except in the mean variant, which pins the band and the level (RL2.11d).
  float lod = L.lodPin >= 0.0 ? L.lodPin : 2.0;
  float cov = max(
    cloudDensityMacro(uvA, lod, L.cover, 1.0, L.mip),
    cloudDensityMacro(uvB, lod, L.cover, 1.0, L.mip)
  );
  float opticalDepth = cov * L.density / max(dir.y, CLOUD_MIN_DIR_Y);
  float a = 1.0 - exp(-opticalDepth);
  vec3 col = uCloudAmbient + uCloudLit * 0.35;
  return mix(sky, col, clamp(a, 0.0, 1.0));
}

/** One layer composited over `sky`. See the header for the model. */
vec3 cloudLayer(
  vec3 sky,
  vec3 dir,
  vec3 camPos,
  vec3 sunDir,
  vec2 wind,
  float time,
  CloudLayer L,
  float hazeM
) {
  if (L.cover <= 0.0 || dir.y < CLOUD_MIN_DIR_Y) return sky;
  if (camPos.y >= L.baseY && camPos.y < L.baseY + L.thicknessM) {
    return cloudInside(sky, dir, camPos, wind, time, L);
  }
  float t = (L.baseY - camPos.y) / dir.y;
  if (t <= 0.0) return sky; // we are above this layer
  vec2 uv = ((camPos.xz + dir.xz * t) + wind * time) / L.tileM + L.uvBias;
  float lod = L.lodPin >= 0.0 ? L.lodPin : cloudLod(uv, L.tileM);
  vec3 m = cloudMacro(uv, L.mip);
  uv += m.xy;
  float cover = cloudMacroCover(L.cover, m.z);

  float a = cloudDensityAt(uv, lod, cover, L.density, L.mip);
  if (a <= 0.0) return sky;

  float shadow = cloudThrough(
    uv, sunDir, lod, L.tileM, L.thicknessM, cover, L.density, L.mip
  );
  float phase = min(skyHgPhase(dot(dir, sunDir), uCloudGeom.w) / CLOUD_PHASE_REF, CLOUD_PHASE_MAX);
  // ambient lights the underside, dimmed where the cloud is thick; the key
  // lights the sunward side through whatever cloud lies above this point
  vec3 col = uCloudAmbient * (1.0 - 0.6 * a) + uCloudLit * phase * (1.0 - shadow);

  // a near-horizon ray crosses tens of kilometres of a 2 km sheet: dissolve
  // distant cloud into the sky it sits in (lib/fog.glsl's idea, tuned for a thin
  // layer instead of the whole air volume). Inside a layer there is no distance.
  float haze = t > 0.0 ? 1.0 - exp(-t / max(hazeM, 1.0)) : 0.0;
  col = mix(col, sky, haze);
  a *= 1.0 - haze * 0.85;
  return mix(sky, col, clamp(a, 0.0, 1.0));
}

/** Both layers over `sky`. `mip`/`lodPin` are the fetch pins (CLOUD_AUTO_* = the
 * normal, derivative-driven path). */
vec3 cloudComposite(
  vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time,
  float mip, float lodPin
) {
  CloudLayer high;
  high.baseY = uCloudGeom.x;
  high.thicknessM = uCloudGeom.y;
  high.tileM = uCloudGeom.z;
  high.uvBias = vec2(0.0);
  high.cover = uCloudShape.x;
  high.density = uCloudShape.y;
  high.mip = mip;
  high.lodPin = lodPin;
  vec3 s = cloudLayer(sky, dir, camPos, sunDir, wind, time, high, uCloudShape.w);

  CloudLayer low;
  low.baseY = uCloudLow.x;
  low.thicknessM = uCloudLow.y;
  low.tileM = uCloudGeom.z * CLOUD_LOW_TILE;
  low.uvBias = CLOUD_LOW_UV;
  low.cover = uCloudLow.z;
  low.density = uCloudLow.w;
  low.mip = mip;
  low.lodPin = lodPin;
  return cloudLayer(s, dir, camPos, sunDir, wind, time, low, uCloudShape.w * CLOUD_LOW_HAZE);
}

/** Equirect lookup of the volumetric layer: u = azimuth atan(x,z), v = elevation
 * / (pi/2), v 0 horizon .. 1 zenith. Must match layer.glsl's main() ray. */
vec2 cloudLabUV(vec3 dir) {
  dir = normalize(dir);
  return vec2(
    atan(dir.x, dir.z) * 0.15915494309189535 + 0.5,
    asin(clamp(dir.y, 0.0, 1.0)) * 0.6366197723675814
  );
}

/** Composite the Cloud Lab layer over any sky radiance: rgb + a * sky. */
vec3 cloudLabOverSky(vec3 sky, vec3 dir) {
  if (dir.y <= 0.0) return sky;
  vec4 c = textureLod(uCloudLabTex, cloudLabUV(dir), 0.0);
  return c.rgb + clamp(c.a, 0.0, 1.0) * sky;
}

// CLOUD_VOLUME_ONLY (the WebGPU shaders, whose clouds are always the volumetric layer): without the sheet path
// three.js has far less to build - it writes every call of a function out anew, here up to 50 times.
#ifdef CLOUD_VOLUME_ONLY
vec3 cloudOverSky(vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time) {
  return cloudLabOverSky(sky, dir);
}
vec3 cloudOverSkyMean(vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time) {
  return cloudLabOverSky(sky, dir);
}
#else
vec3 cloudOverSky(vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time) {
  if (uCloudLabOn > 0.5) return cloudLabOverSky(sky, dir);
  return cloudComposite(sky, dir, camPos, sunDir, wind, time, CLOUD_AUTO_MIP, CLOUD_AUTO_LOD);
}

/** The FOG colour's entry point (lib/atmosFog.glsl, RL2.11d): the same composite,
 * but while `uFogCloudMean` > 0.5 both layers are fetched at the sheet's coarsest
 * band and a pinned mip, so the colour carries the cloud COVER and not the cloud
 * texture. The sky dome, the sea's mirror and the ground shadow keep
 * cloudOverSky(): they are the cloud itself, where the detail is the subject.
 * `?tk=FOGCLOUD` (config `fog.cloudInFog = 'full'`) pins the uniform to 0 and
 * gives the pre-RL2.11d plate back. */
vec3 cloudOverSkyMean(vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time) {
  if (uCloudLabOn > 0.5) return cloudLabOverSky(sky, dir);
  float mean = step(0.5, uFogCloudMean);
  return cloudComposite(
    sky,
    dir,
    camPos,
    sunDir,
    wind,
    time,
    mix(CLOUD_AUTO_MIP, CLOUD_MEAN_MIP, mean),
    mix(CLOUD_AUTO_LOD, CLOUD_MEAN_LOD, mean)
  );
}
#endif
