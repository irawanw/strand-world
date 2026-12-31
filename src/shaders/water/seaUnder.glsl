/* water/seaUnder.glsl - the sea seen from below: Snell's window plus total
 * internal reflection. Writes col and alpha; nothing else runs on this face
 * except the shared fog tail.
 * How to change safely: the window cone comes from the IOR (1.33); the roughness
 * widens the edge and the transmission lobe, never the cone itself. */
#include "water/seaState.glsl"

void seaUnderSide(inout SeaState st) {
  // Outside the ~97-degree cone the underside is a mirror of the deep water;
  // inside it the whole sky is squeezed through, bent by the local roughness.
  vec3 deep = tm(uScatterColor * (st.ambient + st.sun * max(uKeyDir.y, 0.0)) * mix(0.55, 1.35, reflect(-st.V, st.n).y * 0.5 + 0.5));
  const float COS_CRIT = 0.6614; // sqrt(1 - 1/1.33^2)
  float edge = max(st.rough * 1.5, 0.02);
  float win = smoothstep(COS_CRIT - edge, COS_CRIT + edge, dot(st.V, st.n));
  st.col = deep;
  if (win > 0.0) {
    vec3 Tdir = refract(-st.V, st.n, 1.33);
    if (dot(Tdir, Tdir) == 0.0) Tdir = normalize(-st.V - st.n * dot(-st.V, st.n)); // just past the edge
    float Fu = 0.02 + 0.98 * pow(1.0 - max(dot(Tdir, st.n), 0.0), 5.0);
    vec2 wuv = st.uv + st.nS * 0.04;
    // Sky through the window comes from the analytic sky (the depth buffer's far
    // plane says "nothing there"); anything opaque above the water comes from
    // the frame - the hull of a boat, the cliff you are swimming under.
    vec3 above = uRefractOn > 0.5 && texture2D(uSceneDepth, wuv).r < 0.999999
      ? texture2D(uSceneColor, wuv).rgb
      : tm(cloudOverSky(skyRadiance(Tdir, uSunDir), Tdir, vWorld, uSunDir, uWindDir * uWindSpeed, uTime));
    // The sun through the window: a GGX transmission lobe, widened by the roughness.
    float aT = max(st.rough * 1.4, 0.03), mu = max(dot(Tdir, uKeyDir), 0.0);
    float dT = mu * mu * (aT * aT - 1.0) + 1.0;
    st.col = mix(deep, mix(above + tm(st.sun * (aT * aT / (PI * dT * dT)) * 0.25), deep, Fu), win);
  }
  st.col *= 1.0 - 0.55 * max(st.foamCrest, clamp(st.shore.foam, 0.0, 1.0));
  // No Fresnel-driven see-through here: the medium between the eye and the
  // surface is water, so the surface itself is what the pixel is.
  st.alpha = clamp(0.35 + 0.65 * win, 0.0, 1.0);
}
