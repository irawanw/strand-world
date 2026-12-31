// fog.glsl - shared exponential-squared distance fog with an altitude term
// (P1.4; the height term and the sky-coloured fog are). Aerial perspective
// proper (multiple scattering, per-wavelength) stays in P3/P8.
// Inputs: linear color, positive view depth (metres, -viewZ), fog color,
// density (1/m). Spaces: view depth and world altitude (metres).
// Invariant: f(0)=0, f(->inf)=1, and the altitude factor is 1 at/below baseY.
// fogFactor - the 0..1 mix weight alone. The transparent sea needs it for its
// own alpha ( the far water must stop blending whatever is behind the
// horizon), so the curve lives here once and both callers share it.
float fogFactor(float viewDepth, float density) {
  return clamp(1.0 - exp(-density * density * viewDepth * viewDepth), 0.0, 1.0);
}

vec3 exp2Fog(vec3 color, float viewDepth, vec3 fogColor, float density) {
  return mix(color, fogColor, fogFactor(viewDepth, density));
}

// altitudeFalloff - the height term of the fog: 1 at or below baseY, then
// exp(-h/scaleM). h is the MEAN altitude of the ray's two endpoints (the eye and
// the shaded point), which is the standard cheap height fog: a long ray over a
// sea-level basin stays misty even when the eye is 300 m up, and a 400 m ridge
// clears. Marching the ray through the exponential atmosphere is P8; this is one
// exp. scaleM is clamped to >= 1 m so a GUI zero cannot produce a NaN.
float altitudeFalloff(float baseY, float scaleM, float yEye, float yPoint) {
  float h = max(0.5 * (yEye + yPoint) - baseY, 0.0);
  return clamp(exp(-h / max(scaleM, 1.0)), 0.0, 1.0);
}

// bankFogDensity - extra fog density (1/m) from the low cloud bank.
// `bank` is written by render/clouds/cloudSystem.ts as the bank's cover at the eye
// times CLOUD_V1.bankFogDensityM, so 0 outside cloud. It is ADDED to the
// altitude-attenuated mist density rather than multiplied into it: a cloud is its
// own extinction, not valley mist, so its thickness must not thin out with
// altitude - at the 575 m bench the height term alone would leave ten kilometres
// of visibility inside a cloud.
float bankFogDensity(float bank) {
  return max(bank, 0.0);
}
