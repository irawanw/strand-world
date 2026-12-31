/* leafInstance.glsl - OAK3-N2: the ONE instance transform shared by the hero leaf program
 * (tree.vert.glsl) and the sun's depth material. Keeping the quaternion rotation in a chunk
 * means the shadow caster places a leaf at the same point the colour pass drew it.
 * Inputs: iPos (leaf centre + spray offset), iQuat (basis as a quaternion), iData.x = size.
 * L7a fix B: the 16 attribute slots are listed in docs/TUNING.md; iRank holds two per-leaf ranks.
 * Outputs: leafLocal(p) = the blade vertex in the tree's model space. No three.js includes. */
#ifndef STRAND_LEAF_INSTANCE_GLSL
#define STRAND_LEAF_INSTANCE_GLSL
attribute vec3 iPos;
attribute vec4 iQuat;
attribute vec4 iData;        // x size, y shade, z fall rank, w turn rank
attribute vec4 iClump;
/* OAK3-N4 SEASONS: (leafFrac, sizeFrac, turnFrac, -). A leaf whose fall rank is past the
 * share still present collapses to a point; a present leaf expands by sizeFrac. The depth
 * caster reads the SAME uniform, so leaf shadows follow the season with no extra pass. */
uniform vec4 uPheno;
/* OAK3-N14 LIVE: the build holds leaves at MAX density; iRank.x is each leaf's stable density
 * rank in [0,1). uDensity is the current density / maxDensity. uLeafWidth morphs the one baked
 * template between skinny/normal/fat (x = across the blade, z = fold relief). Both are plain
 * uniforms, so dragging the panel costs no rebuild and the depth caster (this same chunk)
 * throws exactly the shadow of the leaves that are still present.
 * OAK3-LOD L7a fix B: iDensity and iBirth used to be two separate float attributes. Every one
 * of the hero program's 16 WebGL attribute slots was taken, so the removal level L_i had
 * nowhere to live and was packed into iData.w (which broke the autumn turn rank). The two
 * PER-LEAF-CONSTANT ranks now share ONE vec2 slot and the freed slot carries `iLevel`. */
attribute vec2 iRank;       // x = density rank [0,1), y = birth rank [0,1]
uniform float uBirth; // reveal only wood born at or before this fraction
uniform float uDensity;
uniform float uLeafWidth;
// tree.vert.glsl declares uTreeScale for the bark-only program too; keep this directive
// comment-free so the build-time #ifndef preprocessor matches it (the SHADOW_PASS twin).
#ifndef STRAND_TREE_SCALE_DECL
uniform float uTreeScale; // N14: divide out the model scale so a leaf keeps its real-world size
#endif
vec3 leafQrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 leafLocal(vec3 p) {
  // A full canopy (leafFrac ~= 1) keeps EVERY leaf. The fall rank is divided by the soft
  // winter keep weight and can exceed 1; step(rank, 1) would wrongly cull those in summer.
  float present = uPheno.x < 0.99 ? step(iData.z, uPheno.x) : 1.0;
  present *= step(iRank.x, uDensity); // OAK3-N14: stable density rank (inside-out via the build)
  present *= step(iRank.y, uBirth); // OAK3-N14b: fill-year shoots appear as the live size grows
  vec3 blade = vec3(p.x * uLeafWidth, p.y, p.z * mix(1.0, uLeafWidth, 0.5));
  return iPos + leafQrot(iQuat, blade * iData.x * uPheno.y * present / max(uTreeScale, 1e-3));
}
#endif
