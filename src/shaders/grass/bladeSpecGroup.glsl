/* grass/bladeSpecGroup.glsl - the blade's TRANSMISSION + SHEEN group: three lobes that
 * are ONE material decision (a highlight on a blade), so they are compiled, killed and
 * priced together.
 *   - grass/bladeBacklight.glsl: the sun THROUGH a thin blade,
 *   - the blade's own Blinn lobe (`uSpecular`, shininess 22 - a waxy tube, not a mirror),
 *   - grass/bladeSheen.glsl: the CP2.5 tip sheen.
 * Why one function: `?rk=SPEC` (debug/kills.ts `REAL_KILLS`, armed as `REAL_SPEC` by
 * render/grass/grassMaterial.ts) compiles all three out for the HF bisect
 * (tools/hf_box.py). The sparkle is a per-pixel event on a sub-pixel blade, so pricing the
 * three apart would only split one symptom into three.
 * Three arms, one branch each:
 *   KILL_REAL_SPEC -> nothing at all (the bisect arm);
 *   REAL_SPEC      -> the lobes, faded by the blade's footprint (bladeFootprint.glsl): a
 *      Blinn highlight on a blade narrower than ~2 px is a per-pixel coin flip, and a
 *      blade that small reflects its whole width as ONE value, so the lobe rides the
 *      footprint down. Transmission keeps every lumen - a broad wrap, not a lobe, and it
 *      is what stops a backlit sward going flat grey;
 *   neither (live) -> the pre-fade lines, so a live page keeps its own program.
 * In: key the shaded key light (canopy- and shadow-dimmed), albedo, nGeom the UNFLIPPED
 *   geometric normal (transmission cares which way the sheet faces the SUN), n the
 *   CAMERA-FLIPPED normal (a highlight exists on the side the eye is on), viewDir, up.
 * Out: the light to ADD (linear).
 * How to change safely: keep the branch order - the kill must beat the arm, or `?rk=SPEC`
 * would render the faded arm instead of nothing. Keep the live branch free of any fade
 * multiply, and re-run the live golden if you touch it. */
vec3 bladeSpecGroup(vec3 key, vec3 albedo, vec3 nGeom, vec3 n, vec3 viewDir, float up) {
  vec3 hv = normalize(uKeyDir + viewDir);
#if defined(KILL_REAL_SPEC)
  return vec3(0.0); // `?rk=SPEC`: no transmission, no lobes
#elif !defined(REAL_SPEC)
  vec3 add = bladeBacklight(key, albedo, nGeom, viewDir, up);
  add += key * pow(max(dot(n, hv), 0.0), 22.0) * uSpecular * vec3(1.0, 0.98, 0.92);
  add += bladeTipSheen(key, n, hv, up);
  return add;
#else
  float lobeFade = bladeLobeFade();
  vec3 add = bladeBacklight(key, albedo, nGeom, viewDir, up);
  add += key * pow(max(dot(n, hv), 0.0), 22.0) * uSpecular * vec3(1.0, 0.98, 0.92) * lobeFade;
  add += bladeTipSheen(key, n, hv, up) * lobeFade;
  return add;
#endif
}
