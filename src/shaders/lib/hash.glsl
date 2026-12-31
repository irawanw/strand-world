/* hash.glsl - the ONE sin-free integer hash for world-scale inputs.
 *
 * Why this file exists: `fract(sin(dot(p, k)) * 43758.5453)` degenerates when `p` grows.
 * `sin` of a ~1e4..1e6 argument loses its mantissa on ANGLE/Vulkan, so neighbouring
 * lattice corners hash to the SAME value: the cell goes flat and its border is a straight
 * edge. `groundMacro()`'s 148 m dry field collapsed that way, and the under-grass tint -
 * a steep function of that field - drew the vista's hundreds-of-metres facets (TRACKER
 * rounds 1-20; view 44 is the measurement: |m(xz+0.5) - m(xz)| is exactly 0 on one
 * side of every facet edge and 0.004 on the other).
 *
 * RULE: never sin-hash at world-scale arguments. Use these.
 *
 * Method: integer mix (xorshift-multiply, the pcg2d/xxHash32 family) on the lattice cell,
 * with the cell wrapped into 16 bits so the arithmetic stays exact. Deterministic per
 * cell, so the world is still seed-stable and a screenshot is reproducible.
 * Contract: hash22(p) -> [0,1)^2 (two decorrelated values), hash12(p) -> [0,1).
 * `p` is in LATTICE units (the caller picks the cell size).
 * How to change safely: keep the outputs in [0,1), keep it branch-free, and mirror any
 * change in the TSL port. Never add a sin path back "for speed" - that is the bug. */
#ifndef STRAND_HASH_GLSL
#define STRAND_HASH_GLSL

uvec2 hashCell(vec2 p) {
  ivec2 i = ivec2(floor(p));
  return uvec2(i) & uvec2(0xFFFFu);
}

uvec2 hashMix(uvec2 c) {
  uint x = c.x * 1664525u + 1013904223u + c.y * 31u;
  uint y = c.y * 1664525u + 1013904223u + c.x * 17u;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  y ^= y >> 13u;
  y *= 0x9e3779b1u;
  y += x;
  y ^= y >> 16u;
  return uvec2(x, y);
}

vec2 hash22(vec2 p) {
  return vec2(hashMix(hashCell(p))) * (1.0 / 4294967295.0);
}

float hash12(vec2 p) {
  return hash22(p).x;
}

/* Worley cell noise - distance in
 * cell units to the nearest jittered lattice point (0 at a point, ~1.4 at the
 * worst corner). The Racomitrium cushion: tips = pow(1 - min(d, 1), 2) is 1
 * at a cell centre (a bright shoot tip), 0 in the dark gaps. 3x3 scan, 9
 * hash22 - call it only inside the moss mask and near the camera. */
float worleyDist(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  float d = 1e9;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 v = o + hash22(i + o) - f;
      d = min(d, dot(v, v));
    }
  }
  return sqrt(d);
}

/* A: the cushion tips are
 * MULTI-SCALE - 9 cm cushions over 4 cm shoots over 2 cm fuzz, mixed
 * 0.45/0.35/0.20 - never one lattice size. `lib/ground.glsl` uses this for
 * the albedo mod (weak, 0.85+0.3*tips) and for the cm NORMAL gradient
 * (strong) - the tips must read as relief, not painted dots. */
float mossTips(vec2 xz) {
  float t9 = pow(1.0 - min(worleyDist(xz / 0.09), 1.0), 2.0);
  float t4 = pow(1.0 - min(worleyDist(xz / 0.04), 1.0), 2.0);
  float t2 = pow(1.0 - min(worleyDist(xz / 0.02), 1.0), 2.0);
  return 0.45 * t9 + 0.35 * t4 + 0.20 * t2;
}

/* Smooth value noise 0..1 at world XZ in cells of 1/freq metres: the clump
 * field that makes grass grow in taller and shorter patches, AND the ground's
 * dry-gap field - lib/ground.glsl's under-tint reads the SAME field with the
 * SAME cap as the blades, so
 * the function lives in the hash chunk both shaders already include.
 * Four hashes and a bilinear mix, once per call - no texture. */
float grassClump(vec2 xz) {
  vec2 i = floor(xz);
  vec2 f = xz - i;
  f = f * f * (3.0 - 2.0 * f);
  // sin-hash -> the shared integer hash (world-scale anchors degenerate the sin one)
  vec4 r = vec4(
    hash12(i),
    hash12(i + vec2(1.0, 0.0)),
    hash12(i + vec2(0.0, 1.0)),
    hash12(i + vec2(1.0, 1.0))
  );
  return mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y);
}


#endif
