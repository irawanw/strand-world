/* lib/atmosFog.glsl - the aerial perspective, ONE copy for the whole world.

 * The fog along a view ray: the sky itself is the fog colour (with the cloud
 * sheet override), the density is the exp2 base scaled by the altitude
 * falloff plus the low bank. Every surface that fades into the distance must
 * run through THIS expression - terrain, grass, forb, bush, tree, rock - or
 * two materials 1 km out disagree about the horizon haze, which is the
 * "vegetation from another game" artifact (CODE_RULES: fog is one expression).
 * water.frag keeps its own variant on purpose: it measures the sky at the
 * surface point, not the camera, and tone-maps the sample; do not fold it in
 * without a golden gate.
 * Inputs: lit radiance (linear), the shaded point in WORLD metres, the
 * camera-space depth vViewZ, and the rig (sun dir, wind dir x speed, seconds,
 * fogHeight (baseY m, e-fold m), fogDensity 1/m, fogBank extra 1/m).
 * Outputs: the fogged radiance; the 1/m density also leaves through `fogD`
 * for the debug views.
 * Invariants: the resolver expands each chunk at most once, so this file
 * pulls fog, sky and clouds itself and any include order stays legal.
 * How to change safely: every consumer shares this expression; the golden
 * cams (tools/golden.mjs, bench/golden/) are the regression net. */
#ifndef STRAND_ATMOSFOG_GLSL
#define STRAND_ATMOSFOG_GLSL
#include "lib/fog.glsl"
#include "lib/sky.glsl"
#include "lib/clouds.glsl"

/** Fogged radiance; `fogD` returns the 1/m density used (debug views). */
vec3 atmosFog(
  vec3 lit,
  vec3 world,
  float viewZ,
  out float fogD,
  vec3 sunDir,
  vec2 windDirSpeed,
  float time,
  vec2 fogHeight,
  float fogDensity,
  float fogBank
) {
  vec3 V = world - cameraPosition;
  vec3 fogDir = normalize(vec3(V.x, max(V.y, 0.02), V.z)); // a down ray stays on the horizon band
  // RL2.11d: cloudOverSkyMean, not cloudOverSky. `fogDir` is grazing for every
  // far pixel (the clamp above), so the sheet hit is tens of km out and the full
  // sheet there is one aliased texel per pixel - the c1 dotted square (RL2.11c:
  // 81 % of it owned by tk=FOG). The mean variant keeps the cloud COVER in the
  // colour and drops the texture; `fog.cloudInFog = 'full'` / `?tk=FOGCLOUD`
  // pins the uniform to 0 and gives the old plate back.
  vec3 fogColor = cloudOverSkyMean(
    skyRadiance(fogDir, sunDir), fogDir, cameraPosition, sunDir, windDirSpeed, time
  );
  fogD =
    fogDensity * altitudeFalloff(fogHeight.x, fogHeight.y, world.y, cameraPosition.y) +
    bankFogDensity(fogBank);
  return exp2Fog(lit, viewZ, fogColor, fogD);
}
#endif
