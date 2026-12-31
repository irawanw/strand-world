/* lib/heroShade.glsl - the TB1 hero shading terms: real PBR bark, per-leaf hue
 * jitter, and the back-light lobe for the single hero plants (`?hero=1`,
 * render/scatter/heroSystem.ts, planner TB1 brief 00:30). Included by
 * tree.frag.glsl and bush.frag.glsl ONLY under `HERO` - no streamed plant
 * compiles a line of it, so the live look cannot move.
 *
 * Uniforms (one bag, built once by heroSystem):
 *   uBarkColor/uBarkNormal/uBarkRough/uBarkAO - ez-tree's own PBR bark set for
 *     the preset's bark type (MIT dep, 1k; sRGB colour, linear detail maps)
 *   uHero  vec4  (bark uv tile, hue jitter as a fraction of a full turn,
 *     leaf thickness [0..1], bark normal gain)
 *   uHeroTint vec3  the leaf filter colour: chlorophyll passes green/yellow and
 *     eats blue - the same curve as grass/bladeBacklight.glsl's uTransmitTint.
 *   uLabCrown vec4 (interior dark, self-shadow, sun clumps, low-sun rake relief) -
 *     OAK1-L3, LAB ONLY: every shipped material writes zeroes and the functions
 *     below return on their first line, so the hero plant and the grove keep the
 *     exact colour.
 *   uMoss vec4 (amount, up-power, moss-from height m, moss-to height m) + uMossColor
 *     vec3 (linear) + uMossMask sampler2D (a BAKED crust mask, R) - OAK1-L5, LAB ONLY,
 *     same rule: the shipped bag writes zeroes and heroMoss() returns its input.
 * In: uKeyDir/vUv/vWorld come from the includer (lib/vegFrag.glsl + its vert).
 * How to change safely: everything lives in this chunk so switching the define
 * off returns the shipped shading EXACTLY; nothing here may read a uniform the
 * shipped programs do not already own beyond the ones listed above. */
uniform sampler2D uBarkColor;
uniform sampler2D uBarkNormal;
uniform sampler2D uBarkRough;
uniform sampler2D uBarkAO;
/* TE2 (planner 13:26, user: the grove is "too bright and unrealistic"): the grove's
 * albedo gains, (bark, leaf). The hero plant writes (1, 1) - the identity - and the v1
 * rows never compile this chunk, so only the ez-tree rows move. A gain, not a new term:
 * it scales the map/sprite albedo before the shared lighting reads it. */
uniform vec3 uHeroGain;

/* OAK1-L3 (planner 19:47, lab only): the crown's SHAPE, from the two cues the crown
 * geometry already carries - `vDepth` (0 at the crown centre, 1 at the shell) and the
 * dome normal the crown pass bakes (70 % crown-radial, render/scatter/mergeParts.ts).
 * The user's photos want a crown near-black inside AND bright in the outer clumps: a
 * wide p10..p90 at the SAME mean. The (interior, shell) AO pair alone cannot buy that -
 * deepening it lowers the mean along with the interior - so the missing half goes here:
 * depth past the AO pair, self-shadow (AO has no sun, so it cannot know a crown has a
 * far side), and key light put back on the outer leaves that face the sun.
 * `uLabCrown` is (interiorDark, selfShadow, sunClump, rakeRelief); zeroes are off,
 * and the shipped hero plant and every grove tree write exactly that
 * (config/oakLab.ts). */
#include "lib/heroCrown.glsl"
uniform vec4 uMoss;
uniform vec3 uMossColor;
uniform sampler2D uMossMask;

/** Hue rotation about the grey axis (IQ's cosine-matrix form): turns the leaf's
 * hue without touching its luminance or saturation. `turn` is a fraction of a
 * full circle, signed. */
vec3 heroHueRot(vec3 c, float turn) {
  float a = turn * 6.2831853;
  const vec3 k = vec3(0.57735027);
  float ca = cos(a);
  float sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

#include "lib/hextile.glsl"

/* SC2c (planner 08:35, user: "we can use image but make sure no repeat pattern"): the bark fetches
 * can go through the SAME hex grid the ground uses (Mikkelsen, JCGT 2022) - three rotated, offset
 * copies of the scan blended by w^uHexA.z, so no copy of the tile ever meets a neighbour edge-on.
 * `uHexA` = (rotStrength, cellTiles, weightExp) and uHexA.y <= 0 turns all of it off: every shipped
 * material writes zeroes, so the hero plant and the grove sample exactly as before. The bark uv is
 * already in TILE units (config/oakSC.ts OAK_SC_TUBES_V1: u round the limb, v up it, in metres
 * divided by the tile), so `st` is that over hexUvScale(cellTiles) and each sample comes back
 * multiplied by the same factor - rotation is orthonormal, so scaling after rotating is exact. */
vec3 heroHexColor(sampler2D tex, vec2 uv2) {
  if (uHexA.y <= 0.0) return texture2D(tex, uv2 * uHero.x).rgb;
  float k = hexUvScale(uHexA.y);
  vec3 w; vec2 s1, s2, s3; mat2 r1, r2, r3; vec2 v1, v2, v3;
  hexFrameIds(uv2 * uHero.x / k, w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
  vec3 W = pow(w, vec3(uHexA.z));
  W /= max(W.x + W.y + W.z, 1e-4);
  return texture2D(tex, s1 * k).rgb * W.x + texture2D(tex, s2 * k).rgb * W.y + texture2D(tex, s3 * k).rgb * W.z;
}

/* A tangent normal belongs to the frame its uv was rotated through, so each copy's xy goes back
 * through its own rotation before blending (hextile.glsl header). */
vec3 heroHexNormal(vec2 uv2) {
  if (uHexA.y <= 0.0) return texture2D(uBarkNormal, uv2 * uHero.x).xyz * 2.0 - 1.0;
  float k = hexUvScale(uHexA.y);
  vec3 w; vec2 s1, s2, s3; mat2 r1, r2, r3; vec2 v1, v2, v3;
  hexFrameIds(uv2 * uHero.x / k, w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
  vec3 W = pow(w, vec3(uHexA.z));
  W /= max(W.x + W.y + W.z, 1e-4);
  vec3 n1 = texture2D(uBarkNormal, s1 * k).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uBarkNormal, s2 * k).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(uBarkNormal, s3 * k).xyz * 2.0 - 1.0;
  n1.xy = r1 * n1.xy; n2.xy = r2 * n2.xy; n3.xy = r3 * n3.xy;
  return normalize(n1 * W.x + n2 * W.y + n3 * W.z);
}

vec3 heroBarkAlbedo(vec2 uv2) {
  return heroHexColor(uBarkColor, uv2) * uHeroGain.x;
}

/* TE2 (planner 13:45): the leaf gain costs saturation in the frame's code values - the
 * crown AO and the gain together pull every leaf toward the grey axis. This puts the
 * colour back around its OWN luma (the standard sat-around-luma form), so a darker crown
 * can keep the green it had. `uHeroGain.z` = 1 is the identity; the hero plant writes 1. */
vec3 heroLeafGain(vec3 c) {
  vec3 g = c * uHeroGain.y;
  return mix(vec3(dot(g, vec3(0.2126, 0.7152, 0.0722))), g, uHeroGain.z);
}

/* Tangent-space detail WITHOUT a baked tangent set: ez-tree's branch uv is
 * (around, along) and the derivative frame of the interpolated world position
 * against that uv IS the tangent frame ("Normal mapping without tangents",
 * Mikkelsen 2010). dpx/dpy are dFdx/dFdy(vWorld), fed by the caller so the
 * derivatives are taken once. */
vec3 heroBarkNormal(vec3 n, vec2 uv2, vec3 dpx, vec3 dpy) {
  vec3 dn = heroHexNormal(uv2);
  dn.xy *= uHero.w;
  vec2 udx = dFdx(uv2) * uHero.x;
  vec2 udy = dFdy(uv2) * uHero.x;
  float r = 1.0 / max(udx.x * udy.y - udy.x * udx.y, 1e-6);
  vec3 T = normalize((dpx * udy.y - dpy * udx.y) * r);
  vec3 B = normalize((dpy * udx.x - dpx * udy.x) * r);
  return normalize(mat3(T, B, n) * dn);
}

/** The bark map's crevice AO, kept inside the tree AO band the shader ships
 * (0.6 interior .. 1.0 shell) so hero wood cannot arrive brighter than its
 * neighbours' crowns. */
float heroBarkAO(vec2 uv2) {
  /* SC2d (planner item e): hex costs three fetches per sample, and the eye reads the lattice in the
   * COLOUR and the shading normal only. AO and the spec lobe are low-frequency - one plain fetch. */
  return mix(0.55, 1.0, texture2D(uBarkAO, uv2 * uHero.x).r);
}

/** One extra spec lobe driven by the bark's roughness map; the shared sunSpec
 * stays untouched so no other plant's highlight can drift. */
vec3 heroBarkSpec(vec3 key, vec3 n, vec3 viewDir, vec2 uv2) {
  float rough = texture2D(uBarkRough, uv2 * uHero.x).r; // SC2d item e: low frequency, one fetch
  float s = pow(max(dot(reflect(-uKeyDir, n), viewDir), 0.0), mix(6.0, 90.0, 1.0 - rough));
  return key * s * (1.0 - rough) * 0.3;
}

/** The back-light lobe (TB1 brief, "the biggest real cue on a tree"), tuned by
 * the planner's 02:36 review: it must GLOW ONLY AT THE RIM against the sun, so
 * the shipped grass term's pow4/0.6 became pow8/0.3 - a tighter, dimmer lobe
 * that never washes the leaf colour to lime. */

/* OAK1-L5 (lab only): MOSS on the wood. Refs 3/10/11 - the green sits on the TOP faces of
 * the limbs and on the trunk base, in patchy crusts; it is not a wash and not round blobs.
 * The patchiness comes from a texture baked once at load (render/veg/mossBake.ts), never
 * from noise computed here: F3 measured 5.5 ms for procedural noise in this program.
 * `uMoss` is (amount, up-power, y-from, y-to). Zeroes are off: the shipped hero plant and
 * every grove tree write them, and the first line returns `albedo` untouched, so no game
 * pixel moves. `n` is the GEOMETRIC world normal - moss follows the shape of the branch,
 * not the bark's micro-relief, which is applied after this. */
/* SC2d (planner item c): the per-vertex MACRO pass, for the space-colonized trunk wearing the tiled
 * scan. The scan is one 1 m square of bark: whatever large light/dark zones the photograph had were
 * divided out by tools/bark_clean.py (they would have repeated every tile), so the tree's own macro
 * shape - the +/- 12 % brightness drift, the hue lean, the damp low trunk, the moss in the cracks -
 * comes from `aMacro`, which is evaluated at the WORLD point of each vertex and so cannot repeat.
 * `uHexA.y > 0` is the marker that this is that material: every shipped material leaves it 0. */
vec3 heroBarkMacro(vec3 albedo, float ao, vec4 macro, vec3 n) {
  if (uHexA.y <= 0.0) return albedo;
  float crack = 1.0 - clamp((ao - 0.55) / 0.45, 0.0, 1.0); // 1 deep in a fissure, 0 on a plate
  float shaded = 1.0 - 0.6 * max(dot(n, uKeyDir), 0.0); // the damp side, the sun's own direction
  albedo *= macro.y * (1.0 + macro.z * vec3(0.05, -0.01, -0.07)); // brightness drift, then a cool lean
  albedo *= mix(1.0, 0.84, macro.w * shaded * crack); // extra AO where it is damp AND cracked
  float m = clamp(macro.x * (0.35 + 0.65 * crack * crack), 0.0, 1.0); // moss sits in the cracks first
  return mix(albedo, uMossColor * (0.75 + 0.25 * macro.y), m * uMoss.x);
}

vec3 heroMoss(vec3 albedo, vec3 n, vec3 world, vec2 uv2) {
  if (uMoss.x <= 0.0) return albedo;
  // pow() on normal.y, not normal.y: a bare normal.y greens the whole upper half of a
  // limb, and the refs keep the south face bare bark.
  float up = pow(clamp(n.y, 0.0, 1.0), uMoss.y);
  // The base is greenest; high limbs keep only their tops. Metres of world y.
  float low = 1.0 - smoothstep(uMoss.z, uMoss.w, world.y);
  float crust = texture2D(uMossMask, uv2).r;
  // max(), not a product. A product greens only faces that are BOTH up AND low, and a
  // trunk base faces OUTWARD-and-down (n.y <= 0 there, so `up` is 0): the first version
  // painted no moss on the trunk at all. The refs are the other way round - the damp zone
  // at the base is crusty whatever the facing (ref10/ref11), and higher up the moss keeps
  // only the top faces (ref3). `low` is that damp zone.
  // Refs 10/11: the crust is thickest on the SHADED side - a sunlit face of the damp
  // zone stays bare bark. `uKeyDir` is already in scope, so this costs no uniform.
  float shade = 1.0 - 0.6 * max(dot(n, uKeyDir), 0.0);
  return mix(albedo, uMossColor, clamp(uMoss.x * max(up, low) * shade * crust, 0.0, 1.0));
}
