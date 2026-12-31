/* grass/bladeBacklight.glsl - the thin-blade transmission lobe (arm
 * `?gBack=1`, config/grass/bladeDetail.ts). A blade seen EDGE-ON is a sheet of
 * leaf a hand's-breadth deep and the key goes straight through it. The
 * translucency term in bladeFragLight is view-independent apart from its sun
 * lobe, so an edge-on blade and a face-on one glow the same and a backlit sward
 * reads as flat grey cut-out. `thin` is 1 as the card turns away from the
 * camera; the lobe points at the sun behind it.
 *
 * Uniforms: uBack (from grass.frag.glsl) = (lobe exponent, gain, tipShare);
 *   gain 0 returns black, which is the arm off and an exact identity add.
 * In: key the shaded key light (already canopy-shaded), albedo, nGeom the
 *   unflipped geometric normal, viewDir camera-facing, up 0 at root 1 at tip.
 *   uTransmitTint (CP2.5, grass.light.transmitTint) = the colour of the key that gets
 *     THROUGH the leaf; (1,1,1) is the live arm and an identity multiply.
 * In: `vSun` the canopy dimming at this blade's root - read ONLY under G_SHADE, because
 *   grass.vert.glsl writes it only there (the same guard `key *= vSun` uses).
 * Out: the light to ADD to the blade (linear).
 * How to change safely: never reuse the camera-flipped normal `n` - transmission
 *   depends on which way the sheet faces the SUN, not the camera. And keep the `vSun`
 *   multiply inside its G_SHADE guard: outside it the varying is never written and the
 *   whole sward reads the glow of a blade standing in open sun. */
uniform vec3 uTransmitTint; // CP2.5 grass.light.transmitTint (linear; 1,1,1 = live)

vec3 bladeBacklight(vec3 key, vec3 albedo, vec3 nGeom, vec3 viewDir, float up) {
  if (uBack.y <= 0.0) return vec3(0.0);
  float gain = uBack.y;
#ifdef G_SHADE
  /* CP2.5: a blade under a crown has no sun to transmit. Before this line the lobe read
   * no shade at all - the sward inside a wood's shadow glowed exactly as hard as the open
   * meadow, which is the "grey wall" the brief names, and it is why the glow could not be
   * raised: raising `uBack.y` lit the shade with it. `vSun` is the SAME multiplier the key
   * light already carries (bladeFragLight), so transmission now dies where the key does. */
  gain *= vSun;
#endif
  float thin = pow(1.0 - abs(dot(nGeom, viewDir)), 2.0);
  /* The tint is a LEAF FILTER, not a light colour: chlorophyll passes green and near-green
   * and eats blue, so the light that arrives on the far side of a blade is greener and
   * yellower than the light that hit it (the classic translucent-leaf transmission curve).
   * It multiplies the lobe, never the albedo, so a dark blade cannot tint a bright one. */
  return key * albedo * gain * thin * pow(max(dot(viewDir, -uKeyDir), 0.0), uBack.x)
    * mix(1.0, up, uBack.z) * uTransmitTint;
}
