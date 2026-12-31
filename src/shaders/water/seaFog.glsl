/* water/seaFog.glsl - the shared fog tail, identical to terrain.frag's, so the
 * sea and the distant land haze the same amount. Runs last on both faces.
 * How to change safely: any change here must be mirrored in terrain.frag - the
 * two must land on the same number at the horizon. */
#include "water/seaState.glsl"

void seaFog(inout SeaState st) {
  // Sky-coloured along this exact ray plus the altitude term. The alpha is
  // pushed up with it so a fogged-out distance never lets the horizon bleed
  // through.
  vec3 Vfog = vWorld - cameraPosition;
  vec3 fogDir = normalize(vec3(Vfog.x, max(Vfog.y, 0.02), Vfog.z));
  // the fog colour carries the clouds too, so a hazy distance shows the weather
  // that is actually over it (same function as the dome, origin = the eye)
  vec3 fogColor = cloudOverSky(
    skyRadiance(fogDir, uSunDir), fogDir, cameraPosition, uSunDir, uWindDir * uWindSpeed, uTime
  );
  float fogD =
    uFogDensity *
      altitudeFalloff(uFogHeight.x, uFogHeight.y, vWorld.y, cameraPosition.y) +
    bankFogDensity(uFogBank);
  float fog = fogFactor(vViewDepth, fogD);
  // Fogging in this space matches the terrain exactly: terrain.frag mixes the
  // same fog colour into its linear colour and tone-maps the result, which lands
  // on the same number as mixing the tone-mapped fog colour in here.
  st.col = mix(st.col, tm(fogColor), fog);
  st.alpha = clamp(st.alpha + fog, 0.0, 1.0);
}
