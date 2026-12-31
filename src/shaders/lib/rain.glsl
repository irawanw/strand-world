// rain.glsl - shared rain pieces: the wet-ground albedo blend (terrain) and
// the ripple rings rain stamps on the sea (water).
// Inputs: uWet 0..1 and uWetDarken, written every frame by
// render/weather/rainSystem.ts into shared/uniforms.ts. Both passes include this
// chunk, so neither can hold a stale copy - the one-writer rule render/light.ts
// uses for the light rig.
// Outputs: wetAlbedo() returns the ground albedo; rainRippleGrad() returns a slope
// (dimensionless, dh/dx) to add to the sea's own wave slopes.
// Model: wetness darkens and slightly saturates the albedo, gated by how flat the
// surface is - water sheets off a 40 deg flank and pools on a bench, and the gate
// is what keeps a wet cliff from reading as a shadowed one. The rings are the
// standard rain-on-water lattice: one impact point per cell, one ring per period,
// each a Gaussian annulus that expands while it flattens. A real splash ring is
// one crest spreading at ~0.6 m/s, which is exactly what `age * maxRm` traces.
// Invariants: rainHash() is a pure function of the cell, so a ring's birth phase
// never changes between frames (a wobbling hash is the classic rain shimmer); the
// returned slope is in the same units as lib/terrainNoise.glsl's bandSlope, so the
// sea's normals do not have to know which field contributed.
// How to change safely: the impact lattice is hashed on the GPU only. The falling
// streaks are seeded from core/rng.ts on the CPU and are deliberately NOT
// correlated with it (same caveat as lib/wind.glsl's two noise twins) - rings do
// not have to land under a particular streak. If you ever want them to, bake the
// lattice to a texture instead of hashing it in both places.

uniform float uWet; // 0..1 ground wetness, lags behind the rain amount
uniform float uWetDarken; // the ground albedo multiplier at full wetness

/** Wet ground: darker, and a little more saturated - a dry slope greys out, a wet
 * one keeps its colour and gains a sheen. `upness` is the surface's dot with +Y,
 * which gates the blend: water sheets off a flank and pools on a bench. */
vec3 wetAlbedo(vec3 albedo, float upness) {
  float w = clamp(uWet, 0.0, 1.0) * smoothstep(0.65, 0.95, upness);
  float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  vec3 saturated = mix(vec3(lum), albedo, 1.18);
  return mix(albedo, saturated * uWetDarken, w);
}

/** Deterministic 2D hash in [0,1) (Dave Hoskins' hash12 pattern, public domain).
 * Deliberately not the CPU rng: the GPU cannot call it, and rings only need to be
 * stable, not reproducible from the world seed. */
float rainHash(vec2 c) {
  vec3 p3 = fract(vec3(c.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

/** Slope of the rain-ring field at world point `p` at time `t` (seconds).
 * cellM spacing of impact points, lifeS seconds per ring, maxRm final radius,
 * widthM annulus sigma, ampM ring height in metres, pxM the world size of ONE
 * PIXEL at this fragment. Callers must skip the call when it is not raining -
 * nine cells of exp() is not free.
 * Anti-aliasing: a centimetre-scale annulus is far under a pixel at 60 m, so the
 * sigma is widened by the pixel footprint (variances add, and a Gaussian blurred
 * by a box behaves the same way - the ring HEIGHT survives while the peak slope
 * falls as amp/sigma, which is exactly what a real blur does). The lattice is then
 * faded by the same 0.35..1.57 rad-per-pixel Nyquist ramp water.frag's bandSlope
 * uses, so the two fields give way to each other instead of one of them shimmering.
 * How to change safely: pxM must stay the world/pixel footprint (fwidth of the
 * world XZ), not a distance - the fade is a sampling theorem, not a fog. */
vec2 rainRippleGrad(
  vec2 p,
  float t,
  float cellM,
  float lifeS,
  float maxRm,
  float widthM,
  float ampM,
  float pxM
) {
  float w2 = widthM * widthM + pxM * pxM;
  float invW2 = 1.0 / w2;
  // 6.2831853 = TAU, spelled out so the chunk stays independent of its host
  float fade = 1.0 - smoothstep(0.35, 1.57, 6.2831853 * pxM / cellM);
  if (fade <= 0.0) return vec2(0.0);
  vec2 base = floor(p / cellM);
  vec2 grad = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      // one impact per cell, one ring per period, the birth phase being the cell's
      // own hash - so the impacts never march across the water in rows
      vec2 centre = (cell + vec2(rainHash(cell), rainHash(cell + 17.31))) * cellM;
      float age = fract(t / lifeS + rainHash(cell + 5.7));
      vec2 d = p - centre;
      float r = length(d);
      float dr = r - age * maxRm;
      float annulus = exp(-dr * dr * invW2);
      float die = (1.0 - age) * (1.0 - age); // the ring flattens as it spreads
      grad += (d / max(r, 1e-3)) * (-2.0 * dr * invW2 * annulus * die);
    }
  }
  return grad * ampM * fade;
}
