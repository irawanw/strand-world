/* lib/vegPlace.glsl - the shared instance transform for scattered props:
 * rock, shrub, tree (the impostor billboards build their own quad).

 * Scale, then yaw about the model's own up (aRotTilt.xy = cos/sin), then the
 * world-space downhill lean: p += t x p tips the whole prop toward the
 * downhill direction the CPU stored, pivoting on the root (the rock rule).
 * Inputs: model-space position/normal, the instance scale, aRotTilt.
 * Outputs: p, n in planted model space; the world translation (cutsBlend
 * base + p) is the caller's, because each material places its own extras.
 * Invariants: the ORDER is yaw-then-lean - the other order swings the lean
 *   sideways with the spin and points boulders uphill. The lean is a
 *   first-order tip, correct to ~1e-3 at TILT_MAX_DEG = 8 deg; do not raise
 *   the tilt past ~15 deg without switching to a real rotation matrix.
 * How to change safely: rock/shrub/tree share this transform; the golden
 *   cams (tools/golden.mjs) are the regression net. */
#ifndef STRAND_VEGPLACE_GLSL
#define STRAND_VEGPLACE_GLSL
attribute vec4 aRotTilt; // (cos, sin of the yaw, tilt.x, tilt.z) per instance

void vegPlace(vec3 pos, vec3 nrm, float scale, out vec3 p, out vec3 n) {
  p = pos * scale;
  vec2 cs = aRotTilt.xy;
  p.xz = vec2(cs.x * p.x - cs.y * p.z, cs.y * p.x + cs.x * p.z);
  n = normalize(nrm);
  n.xz = vec2(cs.x * n.x - cs.y * n.z, cs.y * n.x + cs.x * n.z);
  vec3 t = vec3(aRotTilt.z, 0.0, aRotTilt.w);
  p += cross(t, p);
  n += cross(t, n);
}
#endif
