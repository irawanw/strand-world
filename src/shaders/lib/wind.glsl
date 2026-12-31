// wind.glsl - the GPU twin of world/wind.ts: one wind for the sea, the
// clouds and the precipitation slant ().
// Purpose: give shaders the same wind the CPU sampler gives gameplay, so every
// leaning thing leans the same way.
// Inputs: xz in world metres, t in seconds (U.uTime), dir = unit heading the wind
// blows TOWARD (XZ, north = -Z), speed = mean m/s, gustAmp = 0..1. They are
// parameters, not uniforms, because nothing in lib/ declares uniforms - the
// pass that includes this owns uWindDir/uWindSpeed/uGust from shared/uniforms.ts.
// Outputs: windAt -> velocity in m/s (always parallel to dir), windGustAt ->
// the gust field in [-1,1], windAdvect -> the upwind-pushed sample point.
// Model: identical to the CPU - velocity = dir * speed * (1 + gustAmp * n), with
// n sampled at the point pushed UPWIND by speed * t, so gusts travel downwind at
// the mean speed (the same advection uses for cloud UVs).
// Constants: WIND_NOISE_SCALE_PER_M MUST equal config/wind.ts noiseScalePerM -
// GLSL cannot import TS, so this copy is the only duplication and the CPU test
// (world/wind.test.ts) is what keeps the meaning honest.
// Twin caveat (mirrored in world/wind.ts): the lattice here is the Ashima/webgl-noise
// simplex (MIT), not the seeded permutation table the CPU uses, so the CPU and
// GPU gust PATTERNS are decorrelated while their scale, drift, bounds and mean
// agree. Each effect reads one side only today (sea/clouds/rain are GPU, the
// GUI arrow and gameplay are CPU). The first effect that must agree exactly needs
// the gust baked into a texture both sides sample.
// How to change safely: this chunk is included by water.frag; keep it free of
// uniforms and of any dependency on another chunk (a shared noise chunk arrives
// when a second consumer needs it, not before).
const float WIND_NOISE_SCALE_PER_M = 0.004;

// --- Ashima/webgl-noise simplex 2D (MIT), prefixed so a later chunk cannot
// collide with these names. Output is ~[-1,1]; windGustAt clamps it anyway.
vec2 windMod289v2(vec2 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}
vec3 windMod289v3(vec3 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}
vec3 windPermute(vec3 x) {
  return windMod289v3(((x * 34.0) + 10.0) * x);
}
float windSnoise2(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = windMod289v2(i);
  vec3 p = windPermute(windPermute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return clamp(130.0 * dot(m, g), -1.0, 1.0);
}

/** The point the gust field is sampled at: p pushed upwind by mean speed * t. */
vec2 windAdvect(vec2 xz, vec2 dir, float speed, float t) {
  return xz - dir * (speed * t);
}

/** Gust field in [-1,1] at a world point and time. */
float windGustAt(vec2 xz, vec2 dir, float speed, float t) {
  return windSnoise2(windAdvect(xz, dir, speed, t) * WIND_NOISE_SCALE_PER_M);
}

/** Wind velocity in m/s at a world point and time: dir * mean * (1 + gust). */
vec2 windAt(vec2 xz, vec2 dir, float speed, float gustAmp, float t) {
  return dir * (speed * (1.0 + gustAmp * windGustAt(xz, dir, speed, t)));
}
