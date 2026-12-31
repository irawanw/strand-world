/* lib/vegLight.glsl - the shared sky rig for every plant and scanned stone:
 * grass, forb, bush, tree, rock.

 * Owns the eleven rig uniforms (astronomical sun, key light, sky/ground
 * bounce, the fog triple, time and wind) and the two terms every vegetation
 * fragment used to repeat verbatim: the cloud-shadowed key (vegKeyLight) and
 * the aerial perspective (vegAtmosphere -> lib/atmosFog.glsl).
 * Inputs: the material's uniforms, a world position in metres, camera-space
 * depth. Outputs: key radiance (linear), fogged radiance (linear).
 * Invariants:
 *   - the uniform set here is EXACTLY what every vegetation material sets:
 *     render/materials/shaderUniforms.test.ts fails the build if a shader
 *     reads a uniform its material does not set;
 *   - terrain.frag and water.frag declare the same rig themselves and do NOT
 *     include this chunk; their fog goes through lib/atmosFog.glsl with
 *     parameters, so no uniform is ever declared twice per unit.
 * How to change safely: a new uniform lands HERE and in every vegetation
 *   material (tree/bush/forb/grass/scatter plus the impostor variants) in the
 *   same commit; the golden cams are the regression net. */
#ifndef STRAND_VEGLIGHT_GLSL
#define STRAND_VEGLIGHT_GLSL
#include "lib/atmosFog.glsl"

/* The rig, in the order the two helpers below use it. terrain.frag and
 * water.frag declare the same names for their own pipelines; the names, not
 * a copied run of lines, are the shared contract. */
uniform vec3 uKeyColor; // the light the plant is shaded by (sun, or moon at night)
uniform vec3 uKeyDir;
uniform vec3 uSunDir; // astronomical sun: what the sky (and so the fog) is lit by
uniform float uTime; // seconds since boot: the cloud drift term
uniform vec2 uWindDir; // unit XZ heading, the same one the cloud sheet drifts on
uniform float uWindSpeed; // m/s
uniform float uFogDensity;
uniform float uFogBank; // extra 1/m inside the low bank (cloudSystem)
uniform vec2 uFogHeight; // (baseY m, e-folding height m): the altitude term
uniform vec3 uSkyColor; // hemisphere ambient: sky half
uniform vec3 uGroundColor; // hemisphere ambient: bounce half
/** The key light at one world XZ: the key dimmed by the cloud sheet. */
vec3 vegKeyLight(vec2 xz) {
  return uKeyColor * (1.0 - cloudShadowAt(xz, uSunDir, uWindDir * uWindSpeed, uTime));
}

#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
#include "lib/shadow.glsl"
#endif
/** The key at a surface point: cloud sheet, then (real mode) the cascade shadow. Identical
 * to vegKeyLight(world.xz) when REAL_SHADOW is absent, so live programs do not change.
 * `n` is the GEOMETRIC normal (the bias follows the surface, not its detail bumps) and
 * `viewZ` the positive camera depth, which is what picks the cascade. A fragment that has no
 * world position to offer - a screen-space effect - keeps calling vegKeyLight. */
vec3 vegKeyAt(vec3 world, vec3 n, float viewZ) {
  vec3 key = vegKeyLight(world.xz);
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
  key *= sunShadowAt(world, n, viewZ);
#endif
  return key;
}

/** Aerial perspective with the rig uniforms bound in. */
#ifdef HZ_RULE
varying float vHaze; // lib/horizonRule.glsl: how far into its leave this instance is
#endif
vec3 vegAtmosphere(vec3 lit, vec3 world, float viewZ) {
#ifdef HZ_RULE
  viewZ *= 1.0 + HZ_HAZE * vHaze; // the horizon rule: haze first, as if farther away
#endif
  vec2 wind = uWindDir * uWindSpeed;
  float fogD;
  return atmosFog(lit, world, viewZ, fogD, uSunDir, wind, uTime, uFogHeight, uFogDensity, uFogBank);
}
#endif
