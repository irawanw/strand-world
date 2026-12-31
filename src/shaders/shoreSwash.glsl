/* shoreSwash.glsl - the WebGPU terrain's swash source (S4).
 * Purpose: give the TSL material the SAME swash field the WebGL terrain paints with,
 * instead of a second hand-written copy. This file is only a wrapper: the maths is
 * lib/shore.glsl's swash() (travel-time field -> film thickness, leading-edge foam,
 * wetness), so the two backends cannot drift in a constant.
 * Inputs: xz (world metres) and hgt (ground height above the sea line, m); every
 * uniform and the four shore maps come from the shared bag (U), bound by
 * render/tsl/terrainShoreTsl.ts from the SAME slots the WebGL material uses. It includes
 * lib/shore.glsl only (PI is that chunk's own local) and declares the one uniform the
 * chunk reads but does not declare.
 * Outputs: vec3(film m, edge foam 0..1, wetness 0..1), exactly swash()'s contract.
 * Invariants: no new numbers here; the wrapper adds nothing the GLSL does not do.
 * How to change safely: change lib/shore.glsl and check the SEA_SHORE pair; this file
 * stays a pass-through. */
// shore.glsl reads uTime but does not declare it (each pass declares its own), so the
// wrapper supplies it exactly like terrain.frag.glsl does.
uniform float uTime;
// swash never reads the shore height channel; keep the terrain at its existing
// sampler count by not binding the whole-world depth map here
#define SHORE_NO_WORLD_DEPTH 1
#include "lib/shore.glsl"
#undef SHORE_NO_WORLD_DEPTH

vec3 shoreSwash(vec2 xz, float hgt) {
  return swash(xz, hgt);
}

// GROUND-V2: expose lib/shore.glsl's own coast signed distance to the TSL terrain
// sand paint, so both backends read the exact same bake (no second distance field).
vec4 shoreSdfSample(vec2 xz) {
  return shoreSample(xz);
}

/** GROUND-V2: shared swash body using the shore field the terrain already fetched
 * for the sand band (no second texture lookup per ground pixel). */
vec3 shoreSwashWithSample(vec2 xz, float hgt, vec4 sh) {
  return swashWithShore(xz, hgt, sh);
}
