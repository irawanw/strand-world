/* windPose.glsl - OAK4 Step C3: apply a baked hierarchical pose to a tree-space vertex.
 * Inputs: uPoseQ/uPoseT - the two MRT rows from windPose.frag.glsl (quaternion, translation),
 *   indexed by (axis, phase-copy); uTreeWind - this tree's gust weight 0..1.5.
 * Outputs: windPose() = the posed tree-space point; windPoseRot() rotates a normal by the
 *   same quaternion (kept separate so a normal does not pay for the translation fetch).
 * Invariants: small angles only, so mix(p, posed, uTreeWind) is a safe linear strength blend;
 *   the pose is a RIGID transform, so a leaf and its parent twig (same axis) stay attached to
 *   within float precision - no CPU per-leaf distance fixup is needed.
 * How to change safely: the (axis, copy) fetch layout is the CPU<->GPU contract with
 *   windPose.ts / windPose.frag.glsl; change all three together. */
#ifndef STRAND_WIND_POSE_GLSL
#define STRAND_WIND_POSE_GLSL
uniform sampler2D uPoseQ;
uniform sampler2D uPoseT;
uniform float uTreeWind;
uniform int uPoseRows; // rows per phase copy (256 axes per row)

void windPosePair(float axis, float row, out vec4 q, out vec3 t) {
  int a = int(axis + 0.5);
  ivec2 c = ivec2(a % 256, int(row) * uPoseRows + a / 256);
  q = texelFetch(uPoseQ, c, 0);
  t = texelFetch(uPoseT, c, 0).xyz;
}
vec3 windPoseRot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 windPose(float axis, vec3 p, float row) {
  vec4 q; vec3 t; windPosePair(axis, row, q, t);
  return mix(p, windPoseRot(q, p) + t, uTreeWind);
}
#endif
