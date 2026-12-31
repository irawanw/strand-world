/* forb/headPlace.glsl - the shared tail of the near-head vertex shaders: take a
 * point and normal already in WORLD metres and fill the varyings every head
 * painter reads (the world pair for lighting/fog, view depth, and clip position).
 *
 * Inputs: p, n in world space; the including shader MUST declare vWorld, vNormal
 *   and vViewZ first (lib/vegFrag.glsl on the fragment side, locally on the
 *   vertex side).
 * Outputs: those three varyings plus gl_Position. Nothing else - the dissolve,
 *   the species gates and the pattern varyings stay with the species.
 * Invariants: no world->world transform happens here: the caller has already
 *   resolved the head frame, so both head meshes land on the same stem tip.
 * How to change safely: forbHead.vert.glsl and forbHeadDandelion.vert.glsl both
 *   include this; a new shared varying goes into BOTH declarations, never here. */
#include "lib/horizonRule.glsl"
#ifdef HZ_RULE
uniform vec2 uFarFade; // the forb field's band (the field's own uniform object)
varying float vHaze;
#endif
void headPlace(vec3 p, vec3 n) {
#ifdef HZ_RULE
  // the horizon rule: the head sinks with its stem (the same hzLeave as forb.vert)
  vec2 hz = hzLeave(aXZ, distance(aXZ, cameraPosition.xz), uFarFade.y, uFarFade.y - uFarFade.x);
  p.y -= hz.x * HZ_FLOWER_SINK;
  vHaze = hz.y;
#endif
  vec4 world = vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal = n;
  vec4 mv = viewMatrix * world;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
