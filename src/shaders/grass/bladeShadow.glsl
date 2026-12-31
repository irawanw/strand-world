/* grass/bladeShadow.glsl - the sward in the sun's shadow (RL1 CP1.6,
 * docs/realism/R1_light_shadow.md). Purpose: one lookup PER BLADE, at its root, written to a
 * varying and multiplied into the key in bladeFragLight - the spec's "no grass in the shadow
 * map, grass receives at the root", so a blade never pays a fragment-side fetch and the sward
 * cannot acne against itself.
 * Inputs: the placed Blade (needs `groundY` and the ground normal `gN`, both written by
 * bladeGround) and the sun. Outputs: `vRootShade`, only declared under REAL_SHADOW.
 * Invariants: compiled only under `REAL_SHADOW` and not `KILL_REAL_SHADOW`, so a live program
 * carries no varying and no fetch; `uKeyDir` is declared BEFORE lib/shadow.glsl because that
 * chunk's body reads it and the grass vertex stage never includes lib/vegLight.glsl; the bias
 * slide follows the GROUND normal - the surface the caster occluded - not the blade's own,
 * which faces the camera. How to change safely: include this after bladeState.glsl (it takes
 * the Blade type) and after bladeGround has run; do not move the lookup to the fragment stage
 * without re-measuring `r:grass`, which is the whole reason it is per-blade. */
// The same guard as the write in grass.vert.glsl and the multiply in bladeFragLight.glsl:
// the varying is declared, written and read under one condition or the program will not link.
// `?rk=vegshadow` switches the vegetation receive off and leaves the terrain shadow and the
// passes running - the arm that says what the sward receive costs (CP1.6).
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
uniform vec3 uKeyDir;
#include "lib/shadow.glsl"
varying float vRootShade;

/** The sun's shadow at this blade's root: 1 = lit, 0 = under a stone or a flower. */
float bladeRootShade(const Blade bl) {
  vec3 rootW = vec3(bl.xz.x, bl.groundY, bl.xz.y);
  return sunShadowAt(rootW, bl.gN, -(viewMatrix * vec4(rootW, 1.0)).z, SHADOW_VEG_PCF);
}
#endif
