// shore.glsl - the near-shore wave field: travelling breakers and beach swash.
// Vendored from Humpalumps/Ultra-Water (MIT) - src/water/OceanSurface.js (SHORE_GLSL,
// SWASH_GLSL, shoreWaves) and the ALBEDO block of src/scene/terrain.js, at the pin in
// THIRD_PARTY_NOTICES.md. The two textures it reads are baked by
// src/third_party/ultra-water/ShoreMap.ts (the port of the ref's shoreMap.js) and
// uploaded by render/water/shoreMap.ts.
//
// Uniforms:
//   uShore       RGBA per texel: r = bed height ABOVE the sea line (m), g = signed
//                distance to the coastline (m, POSITIVE offshore), ba = d sdf/dx, d sdf/dz.
//   uTravel      RGBA per texel: r = tau, the seconds a shallow-water front needs from
//                the waterline (NEGATIVE on land, so the phase is continuous across it),
//                gb = the onshore propagation direction, a = the shoaling factor. The
//                texture stores tau / SHORE_TRAVEL_SCALE (a half-float has 0.06 s of
//                resolution at 120 s); `travelSample` multiplies it back.
//   uShorePrev, uTravelPrev - the previous bake of each, sampled in ITS OWN frame.
//   uShoreCentre, uShorePrevCentre - world XZ of the new / previous window centre.
//   uShoreExtent - the window edge length in metres (both windows are square and equal).
//   uShoreFade   - 1 = read the previous bake, 0 = the new one. Animated 1 -> 0 over
//                  WATER_V1.shoreMap.fadeS when a new bake arrives: the window jumps by
//                  rebakeM metres, and without the fade the whole surf zone jumps with it.
//   uShoreWave   - (amplitude m, wavelength m, speed, steepness), config/water.ts.
//   uSwellDir    - unit XZ travel direction of the open-ocean swell: the direction a
//                  coast has to face to take the big sets (lee shores get small ones).
// This chunk reads `uTime` but does NOT declare it: every pass here already declares
// its own (repo convention - chunks declare only their own uniforms), and GLSL wants
// a uniform declared before use, so put `#include "lib/shore.glsl"` BELOW that line.
// Declaring it here as well would be a redeclaration error, because a chunk is
// included at most once (render/shared/glslIncludes.ts).
//
// Spaces: every `xz` is WORLD metres. The maps are sampled through
// `(xz - centre)/extent + 0.5` on a ClampToEdge/LINEAR texture whose texel centres sit
// at `(i + 0.5)/size - 0.5` - the exact mapping ShoreMap.ts writes.
//
// Outputs:
//   shoreWaves(xz, sh) - the shore contribution to the surface: displacement to add to
//     the FFT field, the slope it adds, foam 0..1, the main train's (a, k, omega, phase)
//     and its breaking fraction (the spray pass,), the propagation direction, the
//     plunging lip and the lace left behind in the surf zone.
//   swash(xz, hgt) - what the last bore left on the sand: (film thickness m,
//     leading-edge foam 0..1, wetness 0..1). `hgt` is height above the sea line.
//
// Invariants: breakers and swash read the SAME phase from the SAME field, so the crest
//   that leaves foam on the water is the crest that wets the sand - that is the point of
//   the eikonal travel time and the reason both live in one chunk. Past the window the
//   shore fields fade over the outer 8 % (same smoothstep as sea.glsl depthSample) into
//   a miss whose height comes from the coarse whole-world depth map (-depth), sdf 1e4
//   and travel 0: no breakers there, but the height/depth term cannot jump at the edge.
//   A missing, stale or not-yet-baked map is always the safe error.
// How to change safely: the channel order is a contract with ShoreMap.ts, and
//   world/depth/shoreMap.test.ts pins the signs and ranges on the CPU side. Keep the
//   three `env` gates (distance to coast, |grad sdf| validity, depth) - they are what
//   stops shore trains on a deep straight coast, on a lee shore and past the window.
//   Amplitude is capped by the breaking limit A <= 0.42 * depth + 0.14 and the
//   horizontal compression by the shared `pinch` budget: loosening either folds the
//   heightfield into a vertical glass fin at the break point.

#ifndef SHORE_NO_WORLD_DEPTH
#include "lib/worldDepth.glsl"
#endif

#ifdef SHORE_ARRAY
// WebGPU-only packing: the four RGBA16F shore fields live in the four layers of one
// sampler2DArray, so the terrain fragment binds ONE texture instead of four (WebGPU caps
// sampled textures at 16 per stage; S4's four maps pushed the ground to 17). Layer order
// is the shared U slot order: 0 shore, 1 shorePrev, 2 travel, 3 travelPrev. The WebGL
// program takes the else branch and is byte-identical to the shipped shader.
uniform sampler2DArray uShoreAll;
#else
uniform sampler2D uShore;
uniform sampler2D uShorePrev;
uniform sampler2D uTravel;
uniform sampler2D uTravelPrev;
#endif
uniform vec2 uShoreCentre;
uniform vec2 uShorePrevCentre;
uniform float uShoreExtent;
uniform float uShoreFade;
uniform vec4 uShoreWave; // amplitude m, wavelength m, speed, steepness
uniform vec2 uSwellDir;  // unit XZ travel direction of the open-ocean swell

/** "This texel has no valid front direction" threshold on |travel.yz|^2. */
const float SHORE_DIR_MIN = 0.25;

/** tau's storage divisor in the RGBA16F travel texture. MUST equal SHORE_TRAVEL_SCALE in
 * world/depth/shoreMap.ts, which packs it: a half-float at tau ~ 120 s (a front crossing
 * 1 km of shallow water at the capped celerity) has 0.0625 s of resolution, which is
 * 0.06 rad of phase error - dividing by 8 buys another 8x for one multiply here. */
const float SHORE_TRAVEL_SCALE = 8.0;

vec2 shoreUv(vec2 xz, vec2 centre) {
  return (xz - centre) / uShoreExtent + 0.5;
}

/** 1 inside a shore grid and smoothly 0 over its outer 8 % (sea.glsl depthSample's
 *  same window rule), so the camera-following window edge cannot draw a line. */
float shoreEdgeWeight(vec2 uv) {
  return smoothstep(0.5, 0.42, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
}

/** Outside-window miss: height from the whole-world depth map so water colour/damp
 *  and the swash read the same depth either side of the edge; no breakers (sdf 1e4). */
vec4 shoreMissAt(vec2 xz) {
#ifdef SHORE_NO_WORLD_DEPTH
  return vec4(-60.0, 1e4, 0.0, 0.0);
#else
  return vec4(-worldDepthM(xz), 1e4, 0.0, 0.0);
#endif
}

/** The terrain's sample, with the coast distance kept on its own side through the window
 *  fade. The miss is +1e4 (offshore) but inland sdf is < 0, so the plain blend crossed
 *  sdf = 0 about 887 m from the camera and the sand rule (|sdf| < width) drew a ~1 m sand
 *  line along that square - the two straight lines over the hills (user 12-30). `m` is the
 *  miss share of shorePair's blend; taking it out leaves the baked part, whose size is
 *  then blended instead of its signed value. Inside the window (m = 0) nothing changes. */
vec4 shoreKeepSide(vec2 xz, vec4 r) {
#ifdef SHORE_NO_WORLD_DEPTH
  float wc = shoreEdgeWeight(shoreUv(xz, uShoreCentre));
  float wp = shoreEdgeWeight(shoreUv(xz, uShorePrevCentre));
  float m = 1e4 * mix(1.0 - wc, 1.0 - wp, wp * max(uShoreFade, 1.0 - wc));
  float baked = r.y - m;
  float side = baked < 0.0 ? -1.0 : 1.0;
  return vec4(r.x, side * (abs(baked) + m), r.z, r.w);
#else
  return r;
#endif
}

// One field, new bake cross-faded against the old one (each sampled in its own frame).
// If only one window covers the point, that one wins outright: fading toward a "no
// coast" sentinel would erase the surf zone instead of moving it.
#ifdef SHORE_ARRAY
vec4 shoreFetch(int layer, vec2 uv) {
  return textureLod(uShoreAll, vec3(uv, float(layer)), 0.0);
}
vec4 shorePair(int curLayer, int prevLayer, vec2 uv, vec2 uvPrev, vec4 miss) {
  float wc = shoreEdgeWeight(uv), wp = shoreEdgeWeight(uvPrev);
  vec4 cur = mix(miss, shoreFetch(curLayer, uv), wc);
  vec4 prev = mix(miss, shoreFetch(prevLayer, uvPrev), wp);
  // both windows cover: ease new->previous with uShoreFade; outside the new window
  // the previous bake still owns the band until the next bake replaces it.
  return mix(cur, prev, wp * max(uShoreFade, 1.0 - wc));
}
vec4 shoreSample(vec2 xz) {
  return shoreKeepSide(xz, shorePair(0, 1, shoreUv(xz, uShoreCentre), shoreUv(xz, uShorePrevCentre),
                                     shoreMissAt(xz)));
}
vec4 shoreSampleVertex(vec2 xz) {
  return shorePair(0, 1, shoreUv(xz, uShoreCentre), shoreUv(xz, uShorePrevCentre),
                   vec4(-60.0, 1e4, 0.0, 0.0));
}
vec4 travelSample(vec2 xz) {
  vec4 t = shorePair(2, 3, shoreUv(xz, uShoreCentre), shoreUv(xz, uShorePrevCentre), vec4(0.0));
  return vec4(t.x * SHORE_TRAVEL_SCALE, t.y, t.z, t.w);
}
#else
vec4 shorePair(sampler2D curTex, sampler2D prevTex, vec2 uv, vec2 uvPrev, vec4 miss) {
  float wc = shoreEdgeWeight(uv), wp = shoreEdgeWeight(uvPrev);
  vec4 cur = mix(miss, textureLod(curTex, uv, 0.0), wc);
  vec4 prev = mix(miss, textureLod(prevTex, uvPrev, 0.0), wp);
  return mix(cur, prev, wp * max(uShoreFade, 1.0 - wc));
}
vec4 shoreSample(vec2 xz) {
  return shoreKeepSide(xz, shorePair(
    uShore,
    uShorePrev,
    shoreUv(xz, uShoreCentre),
    shoreUv(xz, uShorePrevCentre),
    shoreMissAt(xz)
  ));
}
vec4 shoreSampleVertex(vec2 xz) {
  return shorePair(
    uShore,
    uShorePrev,
    shoreUv(xz, uShoreCentre),
    shoreUv(xz, uShorePrevCentre),
    vec4(-60.0, 1e4, 0.0, 0.0)
  );
}
vec4 travelSample(vec2 xz) {
  vec4 t = shorePair(
    uTravel,
    uTravelPrev,
    shoreUv(xz, uShoreCentre),
    shoreUv(xz, uShorePrevCentre),
    vec4(0.0)
  );
  return vec4(t.x * SHORE_TRAVEL_SCALE, t.y, t.z, t.w);
}
#endif

// Value noise, the reference's own (hash12 + bilinear smoothstep). Named for this
// chunk so a second noise user in another chunk cannot collide with it.
float shoreHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float shoreNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(shoreHash(i), shoreHash(i + vec2(1, 0)), u.x),
    mix(shoreHash(i + vec2(0, 1)), shoreHash(i + vec2(1, 1)), u.x),
    u.y
  );
}

// Phase offset along the coast, the slowly drifting sets, and how much of the swell a
// coast facing `dir` receives.
float shoreNoisePhase(vec2 xz) {
  return shoreNoise(xz * 0.0042) * 9.0 + shoreNoise(xz * 0.011 + 7.0) * 2.5;
}
float shoreGroup(vec2 xz) {
  return 0.45 + 0.55 * shoreNoise(xz * 0.004 + vec2(uTime * 0.021, -uTime * 0.017));
}
float shoreExposure(vec2 dir) {
  return mix(0.25, 1.0, smoothstep(-0.3, 0.7, dot(dir, uSwellDir)));
}
// Front direction: the eikonal gradient where a front has arrived, else straight up the
// steepest sdf slope (out of the sea, onto the land).
vec2 shoreDir(vec4 sh, vec4 tr) {
  return dot(tr.yz, tr.yz) > SHORE_DIR_MIN
    ? normalize(tr.yz)
    : -sh.zw / max(length(sh.zw), 1e-3);
}

// Travelling breakers on the eikonal travel-time field: phase = w (tau + t) with local
// wavenumber w / sqrt(g * depth), so fronts slow down, bunch up and bend around the
// bathymetry on their way in. Gerstner push along the propagation direction, Green's law
// + ray-tube shoaling, breaking limit A <= 0.42 * depth. Breaking crests pitch forward of
// their base (plunging lip), glow where thin (lip) and leave lace behind in the surf zone.
// `wave0`/`breaking0` are the main train's parameters for the spray pass.
struct Shore {
  vec3 disp;
  vec2 slope;
  float foam;
  vec4 wave0;
  float breaking0;
  vec2 dir;
  float lip;
  float residual;
};

Shore shoreWaves(vec2 xz, vec4 sh) {
  Shore o = Shore(vec3(0.0), vec2(0.0), 0.0, vec4(0.0), 0.0, vec2(0.0), 0.0, 0.0);
  float depth = -sh.x;
  float sdf = sh.y;
  float gl = length(sh.zw);
  float env = smoothstep(180.0, 70.0, sdf) * smoothstep(0.35, 0.8, gl) * smoothstep(-0.9, 0.5, depth);
  if (env <= 0.0 || uShoreWave.x <= 0.0) return o;
  vec4 tr = travelSample(xz);
  vec2 dir = shoreDir(sh, tr);
  o.dir = dir;
  // coasts facing the swell get the big sets, lee shores only small ones
  env *= shoreExposure(dir);
  float shoal = dot(tr.yz, tr.yz) > SHORE_DIR_MIN
    ? tr.w
    : pow(clamp(max(depth, 0.6) / 14.0, 0.04, 1.0), -0.25);
  float cel = sqrt(9.81 * clamp(depth, 0.3, 14.0));
  float amax = 0.42 * max(depth, 0.0) + 0.14;
  float noisePhase = shoreNoisePhase(xz);
  float group = shoreGroup(xz);
  float pinch = 0.85; // total horizontal compression allowed (Jacobian stays > 0.15)
  const float PI = 3.14159265359;
  const float P = 1.6; // narrower crests, flatter troughs
  for (int i = 0; i < 2; i++) {
    float lambda = uShoreWave.y * (i == 0 ? 1.0 : 0.61);
    float w = sqrt(9.81 * 2.0 * PI / lambda) * uShoreWave.z;
    float k = w / cel;
    float a = min(uShoreWave.x * (i == 0 ? 1.0 : 0.45) * env * shoal * group, amax * (i == 0 ? 1.0 : 0.5));
    float ph = w * (tr.x + uTime) + noisePhase * (i == 0 ? 1.0 : 1.37) + float(i) * 2.1;
    float c = 0.5 + 0.5 * cos(ph);
    float s = sin(ph);
    float cp = pow(c, P - 1.0);
    float rel = a / max(depth, 0.05);
    // sections of each crest break early or late (peeling), new layout every wave
    float cycle = floor((ph + PI) / (2.0 * PI));
    float early = shoreNoise(xz * 0.03 + vec2(cycle * 7.3, cycle * 3.1 + float(i) * 31.0));
    float breaking = smoothstep(0.12 + 0.14 * early, 0.3 + 0.2 * early, rel);
    // plunging only around the break point; the inner surf zone runs as a bore
    float pitch = i == 0
      ? 2.0 * uShoreWave.w * a * smoothstep(0.16, 0.28, rel) * (1.0 - smoothstep(0.4, 0.6, rel))
      : 0.0;
    // a heightfield can't overhang: the lean (up to 1.08 * pitch * k of compression just
    // ahead of the crest) and both trains' Gerstner pinch share one budget, so the
    // surface never folds over into a glassy fin
    pitch = min(pitch, 0.35 / (1.08 * k));
    pinch -= 1.08 * pitch * k;
    float qak = min(pinch, uShoreWave.w * a * k * 8.0);
    pinch -= qak;
    float c5 = c * c * c * c * c;
    o.disp.y += a * (2.0 * cp * c - 0.78);
    o.disp.xz += dir * ((qak / k) * s + pitch * c5 * c);
    o.slope += dir * (a * k * P * cp * s / max(1.0 - qak * cos(ph) + 3.0 * pitch * k * c5 * s, 0.2));
    // whitewater: on the crest and trailing behind it once the wave is near breaking
    float psi = mod(ph + PI, 2.0 * PI) - PI;
    float f = breaking * smoothstep(-0.45, 0.0, psi) * exp(-max(psi, 0.0) * 0.8);
    o.foam += f;
    if (i == 0) {
      o.wave0 = vec4(a, k, w, ph);
      o.breaking0 = breaking;
      o.lip = breaking * c5 * smoothstep(0.6, -0.2, psi);
      // (the lace outlives single crests: no peeling, or it would pop between waves)
      o.residual = smoothstep(0.18, 0.4, rel) * (0.3 + 0.45 * exp(-mod(ph, 2.0 * PI) * 0.4));
    }
  }
  return o;
}

// Swash on the beach (terrain shader): every bore reaching the waterline runs up the
// sand to a height R and drains back. Returns (film thickness m, edge foam 0..1,
// wetness 0..1). `hgt` is the ground height above the sea line, in metres.
/** GROUND-V2: swash with the shore field supplied by the caller, so the terrain
 * sand band and the swash share ONE shoreSample() instead of fetching it twice. */
vec3 swashWithShore(vec2 xz, float hgt, vec4 sh) {
  if (hgt < -0.3 || sh.y > 60.0 || uShoreWave.x <= 0.0) return vec3(0.0);
  vec2 dir = shoreDir(sh, travelSample(xz));
  // PROBE: the sdf gradient is stored at 4 m texels, so `length(sh.zw)` dips below the
  // old 0.35 floor in isolated texels along the coast and kills the whole swash there -
  // the black dashes in golden_hour. Testing a tolerant floor.
  float R = 0.55 * uShoreWave.x * shoreExposure(dir) * shoreGroup(xz) * smoothstep(0.15, 0.5, length(sh.zw));
  if (R < 0.02) return vec3(0.0);
  if (hgt > R) return vec3(0.0, 0.0, 0.5 * smoothstep(1.5 * R, R, hgt)); // reached by bigger sets
  float w = sqrt(9.81 * 6.2831853 / uShoreWave.y) * uShoreWave.z;
  // fraction of a period since the last bore reached the waterline (tau = 0 there)
  float s = fract((w * uTime + shoreNoisePhase(xz)) / 6.2831853);
  float eta = R * (s < 0.3 ? sin(s / 0.3 * 1.5708) : cos((s - 0.3) / 0.7 * 1.5708));
  /* The shore map is quantised at `shoreMap.extentM / size` = 4 m texels and `hgt` is
   * smooth, so a plain `eta - hgt` isoline traces straight segments along texel edges -
   * the polygonal dark band the 11-01 shore_wet shot showed. A decimetre-scale jitter of
   * the same order as the film itself raggedizes film, edge foam and lace together (all
   * three read `th`), which is also how a real backwash edge looks. */
  float th = eta - hgt + (shoreNoise(xz * 1.3) - 0.5) * 0.06;
  // The bore's leading edge: a few centimetres of bubbles at the front of the uprush
  // (the ref's band, widened from 5 to 8 cm because on a 6 cm-per-metre beach a 5 cm
  // isoline is one filtered shore texel and reads as nothing).
  float edge =
    s < 0.35 ? smoothstep(-0.015, 0.0, th) * (1.0 - smoothstep(0.0, 0.08, th)) : 0.0;
  // drying since the backwash uncovered this height
  float sPass = 0.3 + 0.7 * acos(clamp(hgt / R, 0.0, 1.0)) / 1.5708;
  float dry = (s > sPass ? s - sPass : s + 1.0 - sPass) * 6.2831853 / w;
  // The lace the backwash leaves: foam does not vanish the instant the water drops, it
  // lingers on the height it has just uncovered and fades over ~2 s. Without it the white
  // line exists for 35 % of the period only, and the shore_wet shot caught the other 65.
  float lace = th < 0.0 ? 0.45 * smoothstep(2.0, 0.1, dry) : 0.0;
  return vec3(max(th, 0.0), max(edge, lace), th > 0.0 ? 1.0 : exp(-dry / 5.0));
}

/** The original entry point: sample the shore field, then the shared swash body. */
vec3 swash(vec2 xz, float hgt) {
  return swashWithShore(xz, hgt, shoreSample(xz));
}
