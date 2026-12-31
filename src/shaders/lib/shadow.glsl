/* lib/shadow.glsl - the sun's cascaded shadow factor (docs/realism/R1, SHADING.md §4).
 * Purpose: one function, `sunShadowAt`, that answers "how much of the sun reaches this
 * surface point" from the three depth maps `render/shadow/shadowSystem.ts` wrote this frame.
 * Inputs: world position, the GEOMETRIC unit normal (not the normal-mapped one: the bias must
 * follow the surface the caster occluded, not its bumps) and positive view depth in metres.
 * Outputs: a multiplier for the key light, 1 = lit, 0 = fully shadowed. Linear radiance
 * space, so the caller multiplies it into the key and nothing else.
 * Invariants: compiled only under REAL_SHADOW (the whole chunk sits behind the define in the
 * including unit, so a live program never sees any of it); in a SHADOW_PASS this chunk is
 * never called (casters do not receive while casting); `uShadowParams.w = 0` returns 1 before
 * any fetch, so the feature is free when the sun is down or a bench arm hid it; the cascade
 * index comes from the same `uShadowSplit` compare as debug view 60 (terrainDebugReal), so the
 * plate and the shading can never disagree; one fetch per tap, five taps, no loop beyond that.
 * Driver note (CP1.3c, measured on the 3060 / ANGLE-Vulkan): a `mat4 vp = i == 0 ? uShadowVP0
 * : (...)` select driven by a varying-derived index compiles and measures fine on the CPU
 * (?dbg=62 green: the program holds U's matrix) yet answers "outside the map" on every pixel -
 * the shadow was dead while the fit, the upload and the varyings were all proven good. So
 * `shadowCascade` and `shadowInside` dispatch with three EXPLICIT calls. Do not fold them
 * back into a select, and do not trust a ternary over mat4 uniforms on this driver.
 * How to change safely: the tap count is an argument, not a second lookup - `sunShadowAt`
 * takes one and the three-argument form passes the terrain's `shadow.pcf`; a caller that
 * fetches in a vertex shader must name a smaller count than the terrain does (CP1.6 learned
 * that the hard way, +0.62 ms for the sward); bias knobs are config (`config/realism.ts` shadow.*), never literals
 * here; the map-space transform lives in `cascadeFit.SHADOW_BIAS`, which is already folded
 * into `uShadowVP*` - so `p` is [0,1] here, not the GLSL clip cube; if a second shader starts
 * including this chunk, keep the `STRAND_SHADOW_EDGES` guard below working (terrain.frag
 * declares uShadowSplit itself, for debug view 60, and defines that name before including). */
#ifndef STRAND_SHADOW_GLSL
#define STRAND_SHADOW_GLSL
uniform highp sampler2DShadow uShadow0;
uniform highp sampler2DShadow uShadow1;
uniform highp sampler2DShadow uShadow2;
uniform mat4 uShadowVP0;
uniform mat4 uShadowVP1;
uniform mat4 uShadowVP2;
#ifndef STRAND_SHADOW_EDGES
uniform vec4 uShadowSplit;
#endif
uniform vec4 uShadowParams;   // x normalBiasTexels, y depthBias, z far fade start m, w strength 0..1
uniform vec3 uShadowTexel;    // world metres per texel, per cascade
uniform vec3 uShadowSizeInv;  // 1 / map size, per cascade

/* How many taps a caller gets when it names none (the terrain: `shadow.pcf`), and the count
 * the vegetation asks for (`shadow.vegPcf`, one: a blade's fetch runs in the VERTEX shader
 * once per blade VERTEX, and five of them cost more than the whole sward is worth on screen).
 * Both default instead of failing: a program that turns REAL_SHADOW on without naming a
 * count - glsl_check's bare `REAL_SHADOW` variant, or a plant material - must compile. */
#ifndef SHADOW_PCF
#define SHADOW_PCF_TAPS 1
#else
#define SHADOW_PCF_TAPS SHADOW_PCF
#endif
#ifndef SHADOW_VEG_PCF
#define SHADOW_VEG_PCF 1
#endif

/** The kernel: the centre plus the four diagonals at `t` (one texel), or the centre alone
 * when `taps` is 1 or SHADOW_PCF is not 5. A rotated grid, not a box: a box's four taps straddle
 * one texel edge and quantise the penumbra into stripes at the map resolution.
 * `defined(SHADOW_PCF) &&` because the ES preprocessor treats an undefined macro in `#if` as
 * an error, not as 0 - a material that turns REAL_SHADOW on without naming a tap count gets
 * the one-tap path instead of a shader that will not compile.
 * CP1.6 bug, caught by looking at the plate: when the count became an argument the average was
 * left OUTSIDE the branch, so a one-tap caller got its single fetch times 0.2 - every plant in
 * the map read 80 % shadowed and a third of the frame went dark with a soft cascade-shaped edge.
 * The average is inside now and divides by the count, so a one-tap caller gets the fetch. */
float shadowTaps(highp sampler2DShadow s, vec3 p, float t, int taps) {
  float sum = texture(s, p);
#if defined(SHADOW_PCF) && SHADOW_PCF == 5
  if (taps > 1) {
    sum += texture(s, p + vec3( t,  t, 0.0)) + texture(s, p + vec3(-t,  t, 0.0))
         + texture(s, p + vec3( t, -t, 0.0)) + texture(s, p + vec3(-t, -t, 0.0));
    sum /= float(taps);
  }
#endif
  return sum;
}

/** One map, one projection: project, reject, fetch. Only ever called through
 * `shadowCascade` / `shadowInside` below, which pick the cascade with an explicit if-chain. */
float shadowMap(highp sampler2DShadow s, mat4 vp, float sizeInv, vec3 world, int taps) {
  vec4 c = vp * vec4(world, 1.0);
  vec3 p = c.xyz / c.w;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  p.z -= uShadowParams.y;
  return shadowTaps(s, p, sizeInv, taps);
}

float shadowPointInside(mat4 vp, vec3 world) {
  vec4 c = vp * vec4(world, 1.0);
  vec3 p = c.xyz / c.w;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 0.0;
  return 1.0;
}

/** One cascade's coverage at a world point. Outside this cascade's map the answer is lit:
 * the neighbour cascade covers that ground, and the caller blends into it.
 * CP1.3c (planner 11:42): three EXPLICIT calls, no `i == 0 ? uShadowVP0 : ...` select. The
 * cascade index comes from a varying, so that select was non-uniform over four mat4 uniforms,
 * and a projection the driver folds away is exactly how a shadow lookup starts answering
 * "lit" everywhere while the CPU-side matrix measures fine (`?dbg=62` proved the matrix in the
 * program is U's, so the select - not the fit - is what was left). */
float shadowCascade(int i, vec3 world, int taps) {
  if (i == 0) return shadowMap(uShadow0, uShadowVP0, uShadowSizeInv.x, world, taps);
  if (i == 1) return shadowMap(uShadow1, uShadowVP1, uShadowSizeInv.y, world, taps);
  return shadowMap(uShadow2, uShadowVP2, uShadowSizeInv.z, world, taps);
}

/** Debug view 61's range flag: the SAME projection and the SAME bounds test as `shadowMap`,
 * reached through the same if-chain, so the probe cannot disagree with the shading. */
float shadowInside(int i, vec3 world) {
  if (i == 0) return shadowPointInside(uShadowVP0, world);
  if (i == 1) return shadowPointInside(uShadowVP1, world);
  return shadowPointInside(uShadowVP2, world);
}

/** The sun's coverage at one surface point: 1 lit, 0 shadowed.
 * The normal offset is `texels * (1.2 - ndl)` (Wronski's normal-offset idea): a surface
 * facing away from the sun needs the largest slide along its normal to clear the caster's
 * own texels, and a surface facing it needs the least. The two cascades are mixed over the
 * last `uShadowSplit.w` metres of the nearer one, so the map change is a gradient and not a
 * line, and everything past `uShadowParams.z` fades to lit before cascade 2's map edge. */
float sunShadowAt(vec3 world, vec3 n, float viewZ, int taps) {
  if (uShadowParams.w <= 0.0) return 1.0;
  int i = viewZ < uShadowSplit.x ? 0 : (viewZ < uShadowSplit.y ? 1 : 2);
  float texelM = i == 0 ? uShadowTexel.x : (i == 1 ? uShadowTexel.y : uShadowTexel.z);
  float ndl = clamp(dot(n, uKeyDir), 0.0, 1.0);
  vec3 off = world + n * (uShadowParams.x * texelM * (1.2 - ndl));
  float s = shadowCascade(i, off, taps);
  float edge = i == 0 ? uShadowSplit.x : (i == 1 ? uShadowSplit.y : uShadowSplit.z);
  float blend = smoothstep(edge - uShadowSplit.w, edge, viewZ);
  if (i < 2 && blend > 0.0) s = mix(s, shadowCascade(i + 1, off, taps), blend);
  s = mix(s, 1.0, smoothstep(uShadowParams.z, uShadowSplit.z, viewZ));
  return mix(1.0, s, uShadowParams.w);
}

/** The terrain's call: the tap count is its `shadow.pcf` knob, a define, so the shipped
 * program carries exactly one kernel. Vegetation names its own count instead. */
float sunShadowAt(vec3 world, vec3 n, float viewZ) {
  return sunShadowAt(world, n, viewZ, SHADOW_PCF_TAPS);
}

/** Debug view 61 (`?dbg=61`, Recipe I): where one surface point actually landed in the maps,
 * which is the only way to tell "the projection missed" from "the map is empty".
 * x = 1 when a cascade map holds the point, y = the coverage the shading would use,
 * z = which cascade answered, as (index + 1) / 3. Same transform, same bias slide, same
 * compare as `sunShadowAt` above - keep the two in step or the plate lies. */
vec3 shadowProbe(vec3 world, vec3 n, float viewZ) {
  int i = viewZ < uShadowSplit.x ? 0 : (viewZ < uShadowSplit.y ? 1 : 2);
  float texelM = i == 0 ? uShadowTexel.x : (i == 1 ? uShadowTexel.y : uShadowTexel.z);
  float ndl = clamp(dot(n, uKeyDir), 0.0, 1.0);
  vec3 off = world + n * (uShadowParams.x * texelM * (1.2 - ndl));
  // CP1.3c: the bounds test goes through `shadowInside`, the same explicit if-chain the
  // shading uses. The old `(i == 0 ? uShadowVP0 : ...)` select over mat4 uniforms is exactly
  // the form that answers "outside" on this driver while the matrix in the program is fine,
  // and a probe that disagrees with the shading it probes is worse than no probe.
  return vec3(shadowInside(i, off), shadowCascade(i, off, SHADOW_PCF_TAPS), (float(i) + 1.0) / 3.0);
}
#endif
