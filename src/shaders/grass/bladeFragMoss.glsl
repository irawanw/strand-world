/* grass/bladeFragMoss.glsl - the moss cushion's borrowed ground GRAIN (MOSS
 * variant only). A cushion is ground, so it borrows the GRAIN of one ground
 * scan. `uMossGrain` is the switch (0 until the pack resolves the slice),
 * `uMossSlice` the array layer, `uMossGrainNorm` 1 / that slice's measured mean
 * so the texel brings detail and not brightness, `vTuftUv` the uv the vertex
 * built from world position plus a per-tuft offset.
 * `uMatAlbedo` is declared here rather than pulled from lib/ground.glsl: this
 * pass needs one fetch, not the whole ground shader, and a chunk may be included
 * only once. The material shares the U.uMatAlbedo OBJECT, so a tuft samples the
 * same pack the ground wears (the library writes that object when the pack
 * lands). */
#ifdef MOSS
uniform sampler2DArray uMatAlbedo;
uniform float uMossGrain;
uniform float uMossSlice;
uniform vec3 uMossGrainNorm;
varying vec2 vTuftUv;

// Exact sRGB -> linear per channel: the local twin of ground.glsl's `groundSrgb`,
// same curve, same pack, so the tuft decodes the texel the way the ground does.
vec3 tuftSrgb(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

/* One fetch from the array the terrain itself samples, its slice mean divided
 * out so only the GRAIN lands on the palette colour. No normal map and no
 * second fetch - the shape comes from the dome normal the vertex already
 * blended onto the ground. */
vec3 bladeMossGrain(vec3 albedo) {
  if (uMossGrain <= 0.5) return albedo;
  vec3 grain = tuftSrgb(texture2D(uMatAlbedo, vec3(vTuftUv, uMossSlice)).rgb);
  return min(albedo * grain * uMossGrainNorm, vec3(4.0));
}
#endif
