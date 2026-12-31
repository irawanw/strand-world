/* grass/bladeFragLight.glsl - thin-foliage shading. The old model (unflipped
 * diffuse with |N.L| x uBackDiffuse on the back) still went black whenever the
 * key light ran along the view axis, so it is replaced by the half-lambert wrap
 * below.
 *   - diffuse: half-lambert, never black (see note at the term);
 *   - ambient uses an UP-biased normal (n + uAmbUp·y, CP1.7; the literal was 1.5), so a blade
 *     always reads
 *     the sky half, never the dark ground bounce;
 *   - the camera-side flip survives ONLY for the sheen lobes at the end;
 *   - two look arms live in their own chunks: the vein ripple
 *     (bladeVein.glsl) and the thin-blade transmission lobe
 *     (bladeBacklight.glsl); both are the identity when their arm is off. */
// Guarded exactly like the declaration in grass/bladeShadow.glsl and the write in grass.vert.
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
varying float vRootShade; // written in grass.vert from sunShadowAt() at the blade's root
#endif
#include "grass/bladeSkyAo.glsl" // CP1.9s: vSkyAo, the sky the blade's root sees

vec3 bladeFragLight(vec3 albedo, float up) {
  vec3 nGeom = bladeVeinNormal(normalize(vNormal + vRound * vAcross));
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 n = nGeom * (dot(nGeom, viewDir) < 0.0 ? -1.0 : 1.0);
  float ao = mix(uRootAo, 1.0, up);
#ifdef G_SHADE
  // sward shade: a dense sward is dark inside even at the tip - the AO the spec's
  // "AO x density" asks for, driven by the same density draw that kept the blade.
  ao *= mix(1.0, uDensDark, clamp(vDens, 0.0, 1.0));
#endif

  vec3 key = vegKeyLight(vWorld.xz);
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
  // CP1.6: the sward in the sun's shadow - the fetch already happened per blade in the vertex.
  key *= vRootShade;
#endif
#ifdef G_SHADE
  key *= vSun; // sward shade: trees shade the grass (canopy field at the root)
#endif
  float ndl = dot(nGeom, uKeyDir);
  /* the blades are
   * camera-facing quads, so with the sun along the view axis every blade
   * normal is ~perpendicular to the key light - ndl ~= 0 on the WHOLE field,
   * and abs()/back-diffuse cannot rescue a normal orthogonal to the light.
   * Those blades fell to hemisphere-ambient-only: dark albedo x 0.05 ambient
   * = sRGB 7 = the black cards. Half-lambert (Burley's wrap): diffuse =
   * (ndl*0.5+0.5)^2 - 0.25 at ndl=0 (no black anywhere), still 1.0 on the
   * sun side, and the falloff to 0 on the true back keeps the sun side the
   * bright side. */
#ifdef MOSS
  /* the cushion is a real domed
   * surface, not a camera card, so it keeps a Lambert-ish term - but with the
   * wrap (ndl+0.4)/1.4 a face at ndl=0 still reads 0.29 of the key, never the
   * 30 %-lit floor the old model let a tilted cushion fall under. Together
   * with the tilt cap in ground.glsl this removes the dark half of the
   * camouflage print. */
  float diffuse = clamp((ndl + 0.4) / 1.4, 0.0, 1.0);
#else
  float hl = max(ndl * 0.5 + 0.5, 0.0);
  float diffuse = hl * hl;
#endif
  /* CP1.7: the up-bias is `uAmbUp`, not the literal 1.5 this line carried. A sward is a
   * volume with one opening - the sky - so the lower half of the interior should see its
   * neighbours, not the hemisphere. Pulling the ambient normal less hard toward +Y darkens
   * the interior AND it is the ONLY term here that touches the tips, which is why it is the
   * knob to raise back if p98 (the lit tips) falls (docs/TUNING.md, docs/realism CP1.7). */
  vec3 nAmb = normalize(nGeom + vec3(0.0, uAmbUp, 0.0));
  // CP1.9s: the skyline eats part of the dome this blade's root sees. Ambient only -
  // `key` and the transmission lobe (grass/bladeSpecGroup.glsl) keep every lumen they
  // have today; the two Blinn lobes fade with the blade's footprint (bladeFootprint).
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * clamp(ao, 0.0, 1.0) * vSkyAo;
  vec3 lit = albedo * (amb + key * diffuse);

  // Back-lit translucency: the sun through a blade, strongest at the tip and
  // only when looking toward the sun - the one term that makes a grass field
  // glow at sunset instead of going flat grey.
  float back = pow(max(dot(viewDir, -uKeyDir), 0.0), 2.0);
  /* the pure sun-gated
   * term left a blade lit ONLY by the hemisphere ambient whenever the view
   * was off-axis from the sun - on the dark macro patches that is sRGB 7.
   * A thin blade transmits some key light from any view angle: keep the
   * sun-facing lobe, add a constant wrap floor. */
  lit += key * albedo * uTranslucency * up * (0.35 + 0.65 * back);
  /* The transmission + sheen group: its own chunk (grass/bladeSpecGroup.glsl), because
   * the three lobes are one decision and `?rk=SPEC` kills all three at once. */
  lit += bladeSpecGroup(key, albedo, nGeom, n, viewDir, up);
  return lit;
}
