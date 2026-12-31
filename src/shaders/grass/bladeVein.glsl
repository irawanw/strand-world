/* grass/bladeVein.glsl - the lengthwise ridges (arm `?gVein=1`,
 * config/grass/bladeDetail.ts). A few furrows run the length of the blade, so
 * the surface turns across its width in a fine ripple. The tilt rides an fwidth
 * fade: once a ridge pair is under two pixels the whole term goes, or it moires
 * across the sward.
 *
 * Uniforms: uVein (from grass.frag.glsl) = (ridges across the full width,
 *   normal tilt); tilt 0 is the arm off, and the early return keeps the off arm
 *   out of the pixel cost and bit-identical to the unperturbed normal.
 * Varyings: vAcross -1..1 across the width, vRound the unit vector the normal
 *   tilts along (both from bladeVertex).
 * In/out: nGeom the rounded geometric normal in, the perturbed normal (length 1)
 *   out - the caller keeps owning the camera-side flip.
 * How to change safely: keep the off arm a literal identity return, or `?gVein=0`
 *   stops being the A/B off; keep the fwidth fade, or the ridges alias. */
vec3 bladeVeinNormal(vec3 nGeom) {
  if (uVein.y <= 0.0) return nGeom;
  float across = abs(vAcross);
  float ripple = cos(across * uVein.x * 3.1415927); // 1 on a crest, -1 in a furrow
  float resolves = 1.0 - clamp(fwidth(across) * uVein.x * 2.0, 0.0, 1.0);
  return normalize(nGeom + vRound * (ripple * uVein.y * resolves));
}
