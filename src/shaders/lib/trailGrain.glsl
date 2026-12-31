/** lib/trailGrain.glsl - the worn path's speck, hex-tiled.
 *
 * Purpose: give the strip's dirt a grain that has NO visible period. The old term was one value
 * noise at one 0.5 m cell plus a 0.213 m octave: a lattice, and at the standing cam the eye finds
 * its period - the user's "copy paste". Three copies of the SAME octave, rotated and offset and
 * blended by weights hashed from a much slower cell, share no period (hex triplanar, in 2D).
 *
 * Inputs: `xz` in world metres on the ground plane. Uniforms below, all zero when no composition
 * arms them, which returns the old single-lattice line verbatim - the shipped world is unchanged.
 *
 * Invariants: brightness and pattern only, never hue (docs/R1_GRASS.md); the blend is a weighted
 * MEAN of three copies of ONE expression, so its range and its mean match the lattice it replaces
 * (measured: mean dirt RGB moved +1.1 / +1.7 / +2.6 % at the c1 width crop, bar 3 %). The weights
 * come from a different lattice than the value they weight, so they cannot bias it. Depends on
 * lib/hash.glsl (hash12) and lib/trail.glsl's trailNoise2 - include AFTER both.
 *
 * How to change safely: keep the three copies the same octave (a different octave per copy moves
 * the strip's mean colour, which is the user's frozen line); keep the unarmed branch identical. */

/** Hex tiling: cell m, rotation per copy rad, offset m, then the slow tone's gain - which is also
 * the arm switch (0 = the old single lattice) - and the metres that tone wanders over. */
uniform vec4 uTrailGrain;
uniform float uTrailGrainTone;

/** The strip's speck: the 0.5 m cell plus the 0.213 m grit the old `comp` term used, the second in
 * the first's period space. ONE expression, so every hex copy keeps its range and its mean. */
float trailGrainOct(vec2 p) {
  return trailNoise2(p) + 0.55 * trailNoise2(p * (0.5 / 0.213));
}

/** The grain at one ground point: three rotated, offset copies blended by weights hashed from a
 * SLOW cell (a different lattice from the value they weight, so no correlation, no bias), then a
 * slow tone that moves brightness over metres so stretches differ without any new colour. */
float trailGrain(vec2 xz) {
  if (uTrailGrain.w <= 0.0) return trailGrainOct(xz / 0.5);
  float cell = max(uTrailGrain.x, 1.0e-3);
  float c = cos(uTrailGrain.y);
  float sn = sin(uTrailGrain.y);
  vec2 q = xz / cell;
  vec2 o = vec2(uTrailGrain.z / cell);
  vec2 r1 = vec2(c * q.x - sn * q.y, sn * q.x + c * q.y) + o;
  vec2 r2 = vec2(c * q.x + sn * q.y, -sn * q.x + c * q.y) - o;
  vec2 cl = floor(xz / max(uTrailGrainTone, 1.0e-3));
  vec3 w = vec3(hash12(cl), hash12(vec2(c * cl.x - sn * cl.y, sn * cl.x + c * cl.y) + o),
                hash12(vec2(c * cl.x + sn * cl.y, -sn * cl.x + c * cl.y) - o));
  float t = max(w.x + w.y + w.z, 1.0e-3);
  float g = (w.x * trailGrainOct(q) + w.y * trailGrainOct(r1) + w.z * trailGrainOct(r2)) / t;
  return g + uTrailGrain.w * trailNoise2(xz / max(uTrailGrainTone, 1.0e-3));
}
