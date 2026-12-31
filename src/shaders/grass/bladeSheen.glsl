/* grass/bladeSheen.glsl - CP2.5 (docs/realism/R2_grass.md CP2.5): the TIP sheen.
 * Purpose: one specular lobe that lives on the top of a blade. The blade's own `uSpecular`
 * lobe (bladeFragLight.glsl) covers the whole card at shininess 22; the sward still read
 * flat at the top because p98 - the brightest 2 % of the near box, i.e. the lit tips - sat
 * under the SHADING s13 window while p2 and p50 were being pushed down by CP1.7's cavity.
 * This is the term that answers the tips without touching exposure: the cavity darkens the
 * interior, transmission lights the back, this catches the eye's side of the top third.
 *
 * Uniforms: uSheen (from grass.frag.glsl, `grass.light`: GRASS_LIGHT_OFF = (0, 1)) =
 *   (gain, Blinn exponent). gain 0 returns black, which is the live arm and an exact
 *   identity add, so `?rk=SWARD` is a one-query A/B of this term with the rest of the group.
 * In: key the shaded key light (canopy- AND shadow-dimmed: a blade in shade gets no sheen,
 *   because `key` already carries `vSun` and the cascade shade), n the CAMERA-FLIPPED
 *   geometric normal, hv the sun/view half-vector, up 0 at root 1 at tip.
 * Out: the light to ADD (linear).
 * How to change safely:
 *   - `n` is flipped on purpose. A highlight has to exist on the side the eye is on;
 *     transmission is about the SUN and keeps the geometric normal (bladeBacklight.glsl).
 *   - keep the exponent ABOVE the blade's own 22. Two lobes at the same width are one
 *     broader glare, which is the flat grey this term exists to break.
 *   - keep the `up` gate. A sheen on the root is a sheen in the dark interior: it lifts p50
 *     (the body of the sward) and destroys the depth CP1.7 bought.
 *   - the MOSS cushion never gets it, and that decision lives HERE, not at the call site
 *     (bladeFragLight.glsl is at the 70-line function cap). A cushion is a domed surface
 *     with a real normal and already carries `uSpecular`; a tip sheen on it is a highlight
 *     on the wrong geometry. This chunk is compiled through grass.frag.glsl's variant list
 *     (tools/glsl_check.mjs), which carries both `MOSS` and `G_SHADE`, so neither branch of
 *     this file can go uncompiled. */
uniform vec2 uSheen; // (gain, Blinn exponent); x = 0 is the live arm

vec3 bladeTipSheen(vec3 key, vec3 n, vec3 hv, float up) {
#ifdef MOSS
  return vec3(0.0);
#else
  if (uSheen.x <= 0.0) return vec3(0.0);
  // Same warm-white bias the blade's own lobe uses, so the two read as one material.
  return key * uSheen.x * pow(max(dot(n, hv), 0.0), uSheen.y) * up * vec3(1.0, 0.98, 0.92);
#endif
}
