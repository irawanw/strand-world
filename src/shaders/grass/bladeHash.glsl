/* grass/bladeHash.glsl - the blade identity hash and the R2 slot sequence.
 *
 * A blade stores nothing: everything about it (place, size, colour, yaw) is a
 * pure function of (patch index, slot). That is what lets a tier change THIN the
 * field (slots drop out) instead of re-shuffling it, which would pop the meadow.
 *
 * Provides:
 *   TAU, R2_X, R2_Z            constants
 *   grassHash(patchIdx, slot, salt) -> vec4 in [0,1)
 * CPU twin: `grassHash` in src/world/scatter/grass.ts; grass.test.ts pins this
 *   body against it for 1000 (patch, slot, salt) triples.
 * How to change safely: change both twins together and keep the two mix rounds
 *   AND the salt. The salts are what make the jitter, height, yaw and density
 *   streams independent. With one round, or no salt, the jitter becomes a
 *   constant (rows on the lattice) and the density draw equals the height (only
 *   tall blades survive). Never hash a raw world float: blades would move when
 *   the patch origin's rounding changes. */

#define TAU 6.28318530718
/* R2 (rank-1 golden-ratio) multipliers: irrational, so the sequence never
 * repeats and any prefix of it is low-discrepancy (a tier is a prefix). */
#define R2_X 0.7548776662
#define R2_Z 0.569840291

/** (patch, slot, salt) -> four independent values in [0,1).
 * Inputs are the integer patch index folded into a 2048-patch ring and the
 * integer slot, so no argument is a large world float (float32 would run out of
 * fraction bits). The name is `patchIdx` because GLSL ES reserves `patch`. */
vec4 grassHash(vec2 patchIdx, float slot, float salt) {
  vec3 p = fract(
    vec3(
      mod(patchIdx.x + 1024.0, 2048.0) * 0.1031,
      mod(patchIdx.y + 1024.0, 2048.0) * 0.103,
      slot * 0.0973
    )
  );
  float c1 = 33.33 + salt * 7.19;
  float d1 = p.x * (p.y + c1) + p.y * (p.z + c1) + p.z * (p.x + c1);
  p = fract(p + d1);
  float c2 = 11.13 + salt * 3.71;
  float d2 = p.x * (p.z + c2) + p.y * (p.x + c2) + p.z * (p.y + c2);
  p = p + d2;
  return fract(vec4((p.x + p.y) * p.z, (p.y + p.z) * p.z, (p.z + p.x) * p.y, (p.x + p.y) * p.x));
}
