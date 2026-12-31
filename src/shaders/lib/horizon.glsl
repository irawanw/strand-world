#ifndef STRAND_HORIZON_GLSL
#define STRAND_HORIZON_GLSL
// horizon.glsl - "is the sun behind the skyline from here?". The answer comes
// from the boot bake in render/shadow/horizonBake.ts: two textures, four
// azimuths per channel set, sampled at the world position and interpolated
// between the two bracketing azimuths.
//
// Uniforms (one shared singleton each, written by horizonBake.ts):
//   uHorizonA - tan(horizon)/4 for azimuths 0..3 (N, NE, E, SE)
//   uHorizonB - tan(horizon)/4 for azimuths 4..7 (S, SW, W, NW)
//   uHorizon  - x strength, y softness (in tangent), z 1/worldSizeM, w on(1)/off(0)
//   uSkyAo    - CP1.9s: how much of the sky-visibility term is on the ambient (config
//               horizon.skyAo, written by horizonBake.ts; 0 in live and pre-bake)
//
// Invariants: `w` is 0 until a bake has run (and in live mode, which never
// bakes), and horizonShade then returns exactly 1.0 - the identity, so an
// unbaked frame is the pre-CP1.8 frame. `sunDir.y <= 0` (night) is the identity
// too: nothing is shaded when nothing casts.
// How to change safely: the /4 scale and the 8-way azimuth layout are mirrored
// in horizonBake.frag.glsl; uHorizon.z must be 1/LOD_V1.worldSizeM, the same
// span the bake wrote, or the map slides under the player.
uniform sampler2D uHorizonA;
uniform sampler2D uHorizonB;
uniform vec4 uHorizon;
uniform float uSkyAo;

/** Channel `i` of the eight-way pair (a holds 0..3, b holds 4..7). */
float horizonPick(vec4 a, vec4 b, int i) { return i < 4 ? a[i] : b[i - 4]; }

/** 0..1: how much of the sun reaches world (x, z) from `sunDir`. */
float horizonShade(vec2 xz, vec3 sunDir) {
  if (uHorizon.w <= 0.0 || sunDir.y <= 0.0) return 1.0;
  vec2 uv = xz * uHorizon.z + 0.5;
  float f = fract(atan(sunDir.x, -sunDir.z) / 6.2831853) * 8.0;
  int i0 = int(floor(f));
  float t = fract(f);
  int i1 = (i0 + 1) - 8 * int(i0 >= 7);
  vec4 a = texture(uHorizonA, uv);
  vec4 b = texture(uHorizonB, uv);
  float tanH = mix(horizonPick(a, b, i0), horizonPick(a, b, i1), t) * 4.0;
  float tanSun = sunDir.y / max(length(sunDir.xz), 1e-4);
  float lit = smoothstep(tanH - uHorizon.y, tanH + uHorizon.y, tanSun);
  return mix(1.0, lit, uHorizon.x);
}

/* CP1.9s (ADOPT_PETALWAKE section C): the SAME eight tangents, read the other way
 * round - not "is the sun behind the ridge" but "how much SKY does this point see".
 * Each azimuth's tan(h) is the sine of its skyline elevation once you take
 * sin(atan(t)) = t/sqrt(1+t^2); only elevations ABOVE the eye clamp the sky dome, so
 * negatives go to 0, and the mean over the eight azimuths is the fraction of the
 * hemisphere the ground itself ate. A hollow or the foot of a slope reads < 1 and its
 * SKY BOUNCE drops; the sun key is untouched (that is horizonShade's job, and CP1.9
 * parked it because this DEM never crosses the sun). Cheap half of UE5's distance-field
 * sky occlusion, for one fetch pair that is already in the texture cache.
 * How to change safely: callers multiply the AMBIENT only (see the ao argument of
 * hemiLambertAO, which scales amb and never the key). `uHorizon.w` is 0 until a bake
 * exists and in live mode, so the identity is the pre-CP1.9s frame - the golden lives
 * on that. Do not fold this into horizonShade: the two answers are independent. */
float horizonSkyVis(vec2 xz) {
  if (uHorizon.w <= 0.0) return 1.0;
  vec2 uv = xz * uHorizon.z + 0.5; // the SAME map uv as horizonShade - do not invent one
  vec4 a = texture(uHorizonA, uv) * 4.0, b = texture(uHorizonB, uv) * 4.0; // tangents
  vec4 sa = a * inversesqrt(1.0 + a * a), sb = b * inversesqrt(1.0 + b * b); // sin(elev)
  float vis = 1.0 - dot(max(sa, 0.0) + max(sb, 0.0), vec4(0.125));
  return mix(1.0, vis, uSkyAo * uHorizon.w);
}

/* The multiplier a material actually calls. The #if lives ONCE, here: the kill
 * (?rk=HORIZON) compiles the fetch away and the call returns exactly 1.0, so every
 * consumer's site is a single line - which is also what keeps a two-line look change
 * clear of the structure ratchet (docs/CODE_RULES.md: longestFn 70). */
float horizonAmbient(vec2 xz) {
#if defined(REAL_HORIZON) && !defined(KILL_REAL_HORIZON)
  return horizonSkyVis(xz);
#else
  return 1.0;
#endif
}
#endif
