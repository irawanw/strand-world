/* lib/vegFrag.glsl - the one fragment preamble for every plant and scanned
 * stone: grass, forb, bush, tree, rock.

 * Pulls in the shared chunks every vegetation fragment needs (lighting,
 * aerial perspective, sky/cloud sampling, wetness, the dissolve dither, the
 * mip-aware cutout rule) plus the sky rig (lib/vegLight.glsl), and declares
 * the varyings the vertex side produces (lib/vegVert.glsl). A material adds
 * only its own extras (atlas/leaf samplers, vPart, vStraw, ...).
 * Inputs: the material's uniforms; the vertex shader must declare MATCHING
 * varyings (unused ones are stripped by the linker, so the vert may omit
 * what the frag never reads).
 * Invariants:
 *   - include order: this file may only use what it includes itself; a
 *     consumer must not re-declare any name from it;
 *   - the varying list is ordered by role, NOT to textually match a vert or
 *     frag list - the linker, not the text, is the contract;
 *   - cutout/dither are included even where unused (forb, grass): a function
 *     nothing calls costs nothing after compilation.
 * How to change safely: a new shared uniform/varying lands HERE and in every
 *   veg material + vert at once; the golden cams are the regression net. */
#ifndef STRAND_VEFRAG_GLSL
#define STRAND_VEFRAG_GLSL
#include "lib/lighting.glsl"
#include "lib/fog.glsl"
#include "lib/sky.glsl"
#include "lib/clouds.glsl"
#include "lib/rain.glsl"
#include "lib/dither.glsl"
#include "lib/cutout.glsl"
#include "lib/vegLight.glsl"

varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ; // camera depth: the fog's path length
varying float vKeep; // the dissolve gate (dithered)
varying vec2 vUv;
varying float vTint; // the macro brightness swing, shared with the ground
varying float vDry; // straw share, capped by uDryMix
#endif

#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
// CP1.6: the plants sit in the sun's shadow (the stones cast, and since CP1.6 so do the flowers).
// AFTER the includes above because lib/shadow.glsl reads uKeyDir, which lib/lighting.glsl declares.
#include "lib/shadow.glsl"
#endif

/** The key light with the sun's shadow folded in (CP1.6). One call site per plant program:
 * forb.frag, the four forbHead*.frag and scatter.frag all build their key the same way, so
 * the lookup lives here rather than five times over. A plant's leaves and petals face every
 * way, so the bias slide follows +Y - the stable normal - not the per-fragment one. Identity
 * on a live URL and under `?rk=shadow`, so nothing of it reaches a shipped program. */
vec3 vegShadowKey(vec3 key, vec3 world) {
// `?rk=vegshadow` is the cost arm for the vegetation receive (CP1.6).
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
  return key * sunShadowAt(world, vec3(0.0, 1.0, 0.0), -(viewMatrix * vec4(world, 1.0)).z, SHADOW_VEG_PCF);
#else
  return key;
#endif
}
