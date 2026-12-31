/* lib/vegVert.glsl - the shared vertex rig for instanced vegetation:
 * shrub, tree, impostor (the rock scatter pulls only lib/vegPlace.glsl).

 * Owns the rig uniforms every vegetation material sets, the per-instance
 * attributes, the cross-staged varyings, and the three blocks every veg
 * vertex shader used to repeat verbatim: the instance transform (vegPlace),
 * the macro tint/straw field (vegTintDry) and the LOD + draw-edge fade
 * (vegFade).
 * Inputs: the material's uniforms + instance attributes. Outputs: the
 * varyings the shared frag rig (lib/vegLight.glsl) reads.
 * Invariants:
 *   - the uniform set here is exactly what every veg material sets
 *     (render/materials/shaderUniforms.test.ts fails the build otherwise);
 *   - uTime and the arrival ramp live in lib/vegReveal.glsl (included below):
 *     an includer must not re-declare uTime (a compile error in one program);
 *   - uSway stays per-file: shrubs sway with a vec2, trees with a vec3
 *     (the third term is the crown flutter);
 *   - a plant wears the SAME dry/brightness field the soil does (the grass
 *     rule, PV-b Q1): both sides read lib/macro.glsl, never a private copy.
 * How to change safely: a new uniform lands HERE and in every vegetation
 *   material (tree/bush/impostor) in the same commit; the golden cams are
 *   the regression net. */
#ifndef STRAND_VEGVERT_GLSL
#define STRAND_VEGVERT_GLSL
#include "lib/cuts.glsl"
#include "lib/wind.glsl"
// hextile for hexHash, macro for the ground's colour field. Order matters -
// macro needs hexHash.
#include "lib/hextile.glsl"
#include "lib/macro.glsl"
#include "lib/hash.glsl"
#include "lib/vegPlace.glsl"
#include "lib/vegReveal.glsl"

uniform vec2 uCamXZ; // camera world XZ, metres: the cuts + the fade distance
uniform vec2 uFade; // far dissolve: start m, ramp width m
uniform vec2 uFadeIn; // near fade-in: start m, ramp width m (the card's arrival)
#ifndef LEAF_INSTANCED
attribute float aStamp; // SC1-S2g: the second the owner moved this instance outward,
#endif
                        // negated if it moved inward; 0 = no stamped change. The CPU
                        // owner writes it (render/scatter/lodBuckets.ts); this file only
                        // plays it - world/scatter/scatter.ts I_STAMP.
uniform float uDryMix; // the straw cap: the field biases, never finishes (R1e)
uniform vec2 uWindDir; // unit XZ heading, the field the sea and clouds read
uniform float uWindSpeed; // m/s
uniform float uGust; // the gust field's amplitude

attribute vec2 aXZ; // instance ground position, world metres
attribute vec3 aCuts; // the cuts the plant follows (lib/cuts.glsl)
attribute vec3 aParams; // x scale, y tint, z atlas row (impostor)

/* The stage interface: the NAMES are the contract (the GLSL linker enforces
 * it), so this list is ordered by role, not to mirror any frag file. */
varying float vViewZ; // camera depth: the fog's path length
varying float vKeep; // the dissolve gate the fragment dithers on
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vTint; // the macro brightness swing, shared with the ground
varying float vDry; // straw share, capped by uDryMix
/** The ground's macro field -> tint + straw: a dry bank grows a dry, duller
 * plant, and the two stay in step because both read the same numbers.
 * tintBase is the per-instance tint draw (aParams.y). */
void vegTintDry(float tintBase) {
  vec4 macro = groundMacro(aXZ);
  float jitter = fract(sin(dot(aXZ + 3.71, vec2(91.7, 23.3))) * 24634.6345);
  vTint = tintBase * (1.0 + macro.x * 0.3);
  vDry = min(uDryMix, smoothstep(uDryRamp.x, uDryRamp.y, macro.y + (jitter - 0.5) * 0.3));
}

// vegCoin (RL2.11e/g) lives in lib/vegReveal.glsl since 12-16: the rock far fade uses it too.

/** The LOD cross-fade + draw-edge gate, per INSTANCE from the same planar
 * distance the CPU used to pick the LOD: the mesh dissolves OUT over
 * [uFade.x, uFade.x + uFade.y] while the impostor/card arrives over the same band
 * via uFadeIn.
 * RL2.11e/f (planner 00:57): the fade resolves per INSTANCE, never per pixel. A
 * plant resting in the middle of that band held keep 0.5 forever, and
 * lib/dither.glsl turned a resting 0.5 into a permanent 4x4 screen door whose two
 * alternates - the card and the hill kilometres behind it - are kilometres apart
 * in depth, so the aerial perspective painted one pixel bright and its neighbour
 * dark: the c1 dotted square (RL2.11c, RL2.11d).
 * ONE coin, two COMPLEMENTARY thresholds (the planner's rule): the dissolving side
 * keeps the plant while `far > h`, the arriving side while `near >= 1 - h`. Over
 * the shared band near = 1 - far, so the two are an exact complement - every plant
 * is mesh XOR impostor, never both (a double) and never neither (a hole). Two
 * independent coins did exactly that, which is why RL2.11e read as a solid mass.
 * `?rk=KEEP` switches the dissolve off entirely (keep 1.0): the detector arm. */
float vegFade() {
#ifdef KILL_REAL_KEEP
  return 1.0;
#else
  float d = distance(aXZ, uCamXZ);
  float far = clamp((uFade.x + uFade.y - d) / max(uFade.y, 1e-3), 0.0, 1.0);
  float near = uFadeIn.y > 0.0 ? clamp((d - uFadeIn.x) / uFadeIn.y, 0.0, 1.0) : 1.0;
  // SC1-S2g: play the stamped transition, do not re-decide it (planner 16:17 rule 2).
  // The SETTLED weight is the distance's own - the two fractions above, unchanged - which
  // is why a still camera's golden does not move by one LSB (s2g vs te1head: 0.000 %,
  // max 0). A stamp says the owner moved this instance OUTWARD at uTime = aStamp; until
  // uRevealS seconds have passed, the form ARRIVING is held back from its own fraction,
  // so the hand-over takes at least uRevealS and cannot be undone by a frame of jitter.
  // Only the outward case is played, and only the arriving side is held:
  //  - holding the LEAVING side instead was tried first (lod_probe, fly route): both
  //    forms drew at full for up to uRevealS, which is an over-draw the eye reads as a
  //    flash - `formJumps` appeared on the tree kind where it had been 0;
  //  - moving INWARD, the form arriving is the mesh, whose own fraction is already ~1 at
  //    the moment the owner decides (that is what the decision is), so there is nothing
  //    there to rate-limit; a negative stamp is therefore read as "no delay".
  // The delay can only ever hide a form that has just appeared, for uRevealS seconds.
#ifndef LEAF_INSTANCED // OAK3-5f: instanced leaves need the attribute slot for their basis
  if (aStamp > 0.0 && uFadeIn.y > 0.0)
    near *= clamp((uTime - aStamp) / max(uRevealS, 1e-3), 0.0, 1.0);
#endif
  float h = vegCoin(aXZ);
  float keep = far > h ? 1.0 : 0.0;
  if (uFadeIn.y > 0.0) keep *= near >= 1.0 - h ? 1.0 : 0.0;
  return keep * vegArrive(aXZ);
#endif
}
#endif
