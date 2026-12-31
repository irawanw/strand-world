/* terrain/terrainLight.glsl - light the shaded ground, then fog it.
 *
 * Same rig as every world material (lib/lighting.glsl): hemisphere ambient x
 * scanned AO, the key dimmed by the cloud shadow (only the key: a cloud takes
 * the sun, not the sky) and by GROUND_AO_ON_KEY of the AO, sun + sky specular
 * with the shared wet sheen. Under the sea line the bed gives way to the water
 * body colour (Beer-Lambert cover) and the direct sun carries the caustic net
 * from the entry point of the refracted ray. Aerial perspective: the fog colour
 * is the sky along this view ray (cloud-overridden), altitude-falloff exp2.
 * How to change safely: the aerial perspective is the shared chunk
 *   lib/atmosFog.glsl (grass/forb/scatter/tree reach it through vegLight) -
 *   materials disagreeing about the sun or the haze is the "vegetation from
 *   another game" look. The hemisphere/key terms below still need mirroring
 *   in the vegetation fragment shaders. */

#include "lib/atmosFog.glsl"

struct TerrainLit {
  vec3 lit;        // fogged linear radiance
  float cloudShade;
  vec3 keyAO;      // key after cloud + AO (debug 12, 36)
  float fogD;      // fog density (debug 15)
  float caustic;   // caustic multiplier (debug 10)
  float depth;     // metres below the sea line
};

/** The caustic net the bed's direct sun gets (1 = undisturbed). */
float terrainCaustic(float depth) {
  if (!(depth > 0.0 && uCausticGain > 0.0)) return 1.0;
  vec3 rs = refract(-uKeyDir, vec3(0.0, 1.0, 0.0), 0.751879699); // 1/1.33
  vec2 entryXZ = vWorld.xz + rs.xz * (depth / rs.y);
  float lod = log2(max(abs(fwidth(vWorld.x)), abs(fwidth(vWorld.z))) * CAUSTIC_TEXELS_PER_M);
  return waveCaustic(entryXZ, depth, lod);
}

TerrainLit terrainLight(vec3 col, vec3 detailN, vec3 n, vec2 sr, float wet) {
  TerrainLit t;
#ifdef KILL_CLOUD
  // cost-probe arm (`?tk=CLOUD`): the cloud sheet's key dimming only. Its
  // inputs (world XZ, sun, wind, time) stay live in atmosFog below, so this
  // arm prices cloudShadowAt itself.
  t.cloudShade = 0.0;
#else
  t.cloudShade = cloudShadowAt(vWorld.xz, uSunDir, uWindDir * uWindSpeed, uTime);
#endif
  vec3 key = uKeyColor * (1.0 - t.cloudShade);
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
  // The occluder term, on the key only: the sky bounce and the fog stay as they are, so a
  // shadow darkens toward the light's colour, not toward black (SHADING.md §4).
  key *= sunShadowAt(vWorld, n, vViewZ);
#endif
  vec3 viewDir = normalize(cameraPosition - vWorld);
  t.keyAO = key * mix(1.0, sr.y, GROUND_AO_ON_KEY);
  float sheen = min(1.0, uWet + wet * uShoreC.w);
  t.depth = uSeaLevel - vWorld.y;
  t.caustic = terrainCaustic(t.depth);
  vec3 sunKey = t.keyAO * mix(1.0, t.caustic, uCausticGain);
  // CP1.9s (ADOPT_PETALWAKE C): how much of the sky dome this ground point sees. It
  // rides in the AO argument, which hemiLambertAO multiplies into the ambient ONLY - the
  // key keeps every lumen, so a hollow goes cool and skyless rather than under-exposed
  // the way a term on both lights would. One fetch pair per fragment, and the map is the
  // CP1.8 bake: no new texture, no new memory, no new bake pass.
  float ao = sr.y * horizonAmbient(vWorld.xz);
  vec3 lit = hemiLambertAO(detailN, col, uKeyDir, sunKey, uSkyColor, uGroundColor, ao);
#ifdef KILL_SPEC
  // cost-probe arm (`?tk=SPEC`): both specular terms. viewDir, sheen and the
  // roughness stay live in the 1e-30 sink (uniform-scaled, unfoldable), so the
  // arm prices the two BRDF calls and not their inputs.
  lit += uSize * 1e-30 * vec3(viewDir.x + viewDir.z, sheen, sr.x);
#else
  lit += sunSpec(detailN, viewDir, uKeyDir, sunKey, sr.x, sheen) +
         skySpec(detailN, viewDir, uSkyColor, sr.x, sheen);
#endif
  if (t.depth > 0.0) {
    float cover = 1.0 - exp(-t.depth * uWaterAbsorb);
    vec3 bed = hemiLambert(n, uWaterDeep, uKeyDir, sunKey, uSkyColor, uGroundColor);
    if (!OFFB(256)) lit = mix(lit, bed * uBedLight, cover);
  }
#ifdef KILL_FOG
  // cost-probe arm (`?tk=FOG`): aerial perspective off. `lit` is still written
  // out, so nothing upstream dies; this arm prices atmosFog (its sky-along-ray
  // colour, the cloud override and the altitude exp2).
  t.fogD = 0.0;
  t.lit = lit;
#else
  t.lit = atmosFog(
    lit, vWorld, vViewZ, t.fogD,
    uSunDir, uWindDir * uWindSpeed, uTime, uFogHeight, uFogDensity, uFogBank
  );
#endif
  return t;
}
