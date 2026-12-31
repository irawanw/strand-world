/* shadowDepth.frag.glsl - the caster fragment for the sun's depth maps.
 * Purpose: write nothing but depth. Every caster in the world already has a vertex shader
 * that puts its vertices exactly where the colour pass draws them, so the depth variant
 * reuses that vertex shader (`shadowCasters.depthMaterialFor`) and needs a fragment that
 * only decides whether this pixel exists.
 * Inputs: `vKeep` from the caster's own vertex shader (the distance dissolve), and under
 * ALPHA_TEX the main material's coverage sampler plus `vUv`. ALPHA_TEX is a define whose
 * VALUE names the sampler (`{ ALPHA_TEX: 'uLeaf' }`), set per caster by `depthMaterialFor`.
 * Under ALPHA_LEAF the caster also publishes `vLeaf` (see below).
 * Outputs: no colour (`colorWrite: false` on the material); the depth the vertex stage wrote.
 * Invariants: the dissolve and the alpha test are the SAME tests as the colour pass, so a
 * plant that is half-faded casts a half-faded shadow - a shadow that appears before the
 * object does is the bug this file exists to prevent; the threshold is the colour pass's
 * mip-aware `cutoutThreshold` (lib/cutout.glsl), not a second knob. CP1.4 changed the bare
 * 0.5 to that call: an ez-tree leaf sprite's mip mean is ~0.15, so a fixed 0.5 would delete
 * a distant crown's shadow whole instead of letting it go solid. `gl_FragColor` is written
 * for the driver only.
 * How to change safely: a caster whose vertices move for another reason (wind sway in a
 * later phase) needs that offset in its vertex shader, not here; if a caster needs a
 * different coverage test, add a second define rather than a branch. */
#include "lib/dither.glsl"
#include "lib/cutout.glsl"

varying float vKeep;
#ifdef ALPHA_TEX
varying vec2 vUv;
uniform sampler2D ALPHA_TEX;
#endif
// ALPHA_LEAF: this caster is ONE mesh holding solid parts (bark, twigs) and alpha-cut leaf
// cards, and its vertex shader already says which is which in `vLeaf` (`aPart`). The colour
// pass cuts only where vLeaf > 0.5 - a twig's uv indexes the leaf map at mostly-transparent
// texels, and cutting on it discarded every trunk in the world (the V1a "nothing renders"
// bug) - so the depth pass must gate the same way or a tree casts its leaves and no trunk.
#ifdef ALPHA_LEAF
varying float vLeaf;
#endif

void main() {
  dissolve(vKeep);
#ifdef ALPHA_TEX
  float cover = texture2D(ALPHA_TEX, vUv).a;
#  ifdef ALPHA_LEAF
  cover = mix(1.0, cover, step(0.5, vLeaf));
#  endif
  if (cover < cutoutThreshold(ALPHA_TEX, vUv, 0.5)) discard;
#endif
  gl_FragColor = vec4(1.0);
}
