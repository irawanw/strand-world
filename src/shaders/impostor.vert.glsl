/* impostor.vert.glsl (V1b) - one BAKED tree: a single quad, turned to the nearest
 * of the eight baked views, sized to the tree it stands for.
 * Purpose: past SCATTER_V1.tree.lodM a tree is a mark on the skyline, not an
 * object, so it costs one quad and one fetch instead of a few thousand triangles
 * (TERRAIN_GUIDE 15 "trees 0-2 km, impostors past ~300 m", PLAN V1b).
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); `position` is the variant's
 * quad in METRES (x across, y up from the root plate, the same extents the bake
 * framed); `uv` is 0..1 inside its atlas cell; out = world + clip.
 * Attributes: aXZ, aCuts, aParams (scale, albedo gain, model index) from the same
 *   interleaved record the mesh reads, plus aHeight (the variant's height at scale
 *   1). aRotTilt is deliberately NOT declared: a billboard has no yaw to apply, and
 *   declaring an attribute the geometry does not carry is a link error.
 * Uniforms: uCuts, uCamXZ, uFade/uFadeIn (the same dissolve pair as the mesh),
 *   uSway (see tree.vert.glsl), uAtlasCell = (1/views, 1/rows) of the atlas, the
 *   wind trio, and the macro field's three via lib/macro.glsl.
 * Outputs: vWorld/vNormal/vUv/vTint/vDry/vViewZ/vKeep - the mesh's set minus
 *   vLeaf, which only the mesh program declares.
 * Invariants:
 *   - the quad's world extents are the BAKE's extents, so a branch that was 20 cm
 *     wide in the picture is 20 cm wide in the world at any distance; only the
 *     instance scale changes it, which is what lets the mesh and the impostor
 *     crossfade without a size pop.
 *   - the billboard is CYLINDRICAL (camera right projected on the ground, world up):
 *     a full screen-facing quad would tilt the trees when the camera rolls or looks
 *     down a slope, and a grove on a hillside would look fallen.
 *   - the view index is the nearest baked azimuth, so the picture and the silhouette
 *     turn in 45 deg steps while the QUAD turns continuously: pop-free at the sizes
 *     this LOD is used at (the tree is under ~40 px tall there).
 *   - under `SHADOW_PASS` that azimuth comes from the SUN, not the eye (CP1.5): a baked
 *     cell is a picture of the crown from one direction, and the direction the light
 *     looks from is the one whose silhouette lands on the ground.
 *   - the fake normal is the direction back to the eye with an upward bias, NOT the
 *     view's own facing: a per-view normal would step the lighting every 45 deg,
 *     which reads as a flicker while walking. A dome's visible side faces you, so
 *     this is also the physically right average.
 * How to change safely: the atlas layout (8 views x one row per model, baked in
 *   model order) is shared with render/scatter/treeAssets.ts; changing the view
 *   count means changing ATLAS_VIEWS there and uAtlasCell here together. */
#include "lib/vegVert.glsl"

uniform vec3 uSway;
uniform vec2 uAtlasCell; // (1/views, 1/rows)

attribute float aHeight;

#ifdef SHADOW_PASS
// Declared here and only for the depth pass: the main pass's vertex stage never reads the
// sun, and the live program must not grow a uniform it does not use (CP1.5). The uniforms
// object is SHARED with the colour material (shadowCasters.depthMaterialFor), so the value
// is already the one the fragment side of the colour pass reads.
uniform vec3 uSunDir;
#endif

void main() {
  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  float scale = aParams.x;
  float ownH = max(aHeight * scale, 1e-3);

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 right = normalize(vec3(camRight.x, 0.0, camRight.z));
#ifdef SHADOW_PASS
  // A baked view is a picture of the tree from ONE azimuth. In the sun's pass the azimuth
  // that matters is the sun's, not the eye's, so the quad turns to the LIGHT: `toCam` is the
  // horizontal direction a face must turn to catch it (uSunDir points TO the sun). Read the
  // eye here instead and a tree lit from behind casts the silhouette of the tree seen from
  // the side - a thin line, which is the failure this line exists to prevent (CP1.5).
  vec3 toCam = vec3(uSunDir.x, 0.0, uSunDir.z);
#else
  vec3 toCam = vec3(cameraPosition.x - aXZ.x, 0.0, cameraPosition.z - aXZ.y);
#endif

  // The baked view whose azimuth is nearest this one.
  float az = atan(toCam.x, toCam.z);
  float stepA = 6.2831853 * uAtlasCell.x;
  float idx = floor(mod(az + stepA * 0.5, 6.2831853) / stepA);
  vUv = vec2((idx + uv.x) * uAtlasCell.x, (aParams.z + uv.y) * uAtlasCell.y);

  // Sway: the same law as the mesh, so the crossfade does not change how the tree
  // moves. The flutter is a mesh-only detail (a baked picture cannot shiver).
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  float phase = hash12(aXZ) * 6.2831853;
  float ratio = max(position.y * scale, 0.0) / ownH;
  float speed = length(w);
  vec2 dir = speed > 1e-4 ? w / speed : uWindDir;
  vec2 sway =
    dir * (uSway.x * ratio * ratio * ownH * speed * (0.75 + 0.25 * sin(uTime * uSway.y + phase)));

  vec3 world =
    vec3(aXZ.x, base, aXZ.y) + right * (position.x * scale) + vec3(0.0, position.y * scale, 0.0);
  world.xz += sway;
  vWorld = world;
  vNormal = normalize(vec3(toCam.x, 0.8 * max(1.0, length(toCam)), toCam.z));

  vegTintDry(aParams.y);

  vec4 mv = viewMatrix * vec4(world, 1.0);
  vViewZ = -mv.z;
  vKeep = vegFade();
  gl_Position = projectionMatrix * mv;
}
