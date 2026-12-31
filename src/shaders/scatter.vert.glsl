/* scatter.vert.glsl (PV-a) - plant one scanned rock on the DRAWN terrain.
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); out = world + clip.
 * Attributes - one interleaved 13-float record per instance, the layout
 * src/world/scatter/scatter.ts writes (INSTANCE_STRIDE):
 *   aXZ       vec2  instance root, world XZ
 *   aCuts     vec3  the PLANTED BASE: the R2 cut channels at aXZ minus the sink
 *   aRotTilt  vec4  yaw as cos/sin, then the lean axis-angle (x, z), y implicit 0
 *   aParams   vec3  uniform scale, albedo gain, model index (the mesh already is
 *                   one model, so the shader does not read this one)
 *   aBirth    float the uTime second this instance became drawable
 *             (lib/vegReveal.glsl ramps the keep from it)
 * Uniforms: uCuts (lib/cuts.glsl), uCamXZ this frame's camera XZ,
 *   uFade (x = distance where the far dissolve starts, y = its width, metres).
 * Outputs (varyings): vWorld/vNormal world, vUv the scan's own uv, vTint the
 *   albedo gain, vViewZ for fog, vKeep 1 = solid, 0 = fully dissolved.
 * Invariants: the height comes from `cutsBlend` - the same expression the terrain
 *   vertex shader evaluates at the same world XZ - so a rock cannot drift off the
 *   surface it stands on while the LOD cuts cross over as the camera moves, which
 *   is the artifact this whole file exists to avoid. The channels are already
 *   sunk, so nothing here needs to know the model's height.
 *   - the arrival ramp (lib/vegReveal.glsl): a rock whose cell landed this
 *     frame dithers in over `uRevealS` instead of appearing at full strength.
 * How to change safely: the transform (yaw-then-lean) is lib/vegPlace.glsl,
 *   shared with shrub/tree - the ORDER and the tilt bound live there. */
#include "lib/cuts.glsl"
#include "lib/vegPlace.glsl"
#include "lib/vegReveal.glsl"
#include "lib/horizonRule.glsl"

uniform vec2 uCamXZ; // camera world XZ, metres
uniform vec2 uFade; // dissolve start m, ramp width m

attribute vec2 aXZ;
attribute vec3 aCuts;
attribute vec3 aParams;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vTint;
varying vec3 vRockP; // metres in the stone's own frame, shifted per instance (rockSkin.glsl)
varying float vViewZ;
varying float vKeep;
#ifdef HZ_RULE
varying float vHaze; // horizon rule: how far into its leave this rock is (haze weight)
#endif

void main() {
  vec3 p;
  vec3 n;
  vegPlace(position, normal, aParams.x, p, n);

  // from the root, not from vWorld: the ground's LOD cuts move vWorld.y as you walk
  vRockP = p + vec3(fract(aXZ.x * 0.371), 0.0, fract(aXZ.y * 0.457)) * 9.0;

  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  vWorld = vec3(aXZ.x, base, aXZ.y) + p;
#ifdef HZ_RULE
  // horizon rule (src/lod/horizonRule.ts): aParams.z is this rock's own far edge
  // (packed by cellPlanner); it sinks over its band and hazes, no dissolve.
  float dz = distance(aXZ, uCamXZ);
  vec2 hz = hzLeave(aXZ, dz, aParams.z, aParams.z < uFade.x ? HZ_CRUMB_BAND : uFade.y);
  vWorld.y -= hz.x * HZ_SINK_DEPTH * aParams.x;
  vHaze = hz.y;
#endif
  vNormal = normalize(n);
  vUv = uv;
  vTint = aParams.y;

  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
  // The dissolve is decided per INSTANCE (not per pixel) from the same planar
  // distance the CPU used to pick the LOD, so the last `uFade.y` metres before
  // the draw edge fade instead of popping out of existence.
  float d = distance(aXZ, uCamXZ);
#ifdef HZ_RULE
  vKeep = hz.x < 1.0 ? vegArrive(aXZ) : 0.0;
#else
  // 12-16 (user: "weird terrain texture block square ... fixed long ago, reappeared"):
  // the rock far fade resolves per INSTANCE with the RL2.11e/g coin, never per pixel.
  // A rock resting inside [uFade.x, uFade.x + uFade.y] held a fractional keep forever,
  // and the 4x4 dissolve dither turned every such rock patch into a dotted square on the
  // ground (fly view, coast_forest). Same statistics, one surface per pixel.
  float far = clamp((uFade.x + uFade.y - d) / max(uFade.y, 1e-3), 0.0, 1.0);
  vKeep = (far > vegCoin(aXZ) ? 1.0 : 0.0) * vegArrive(aXZ);
#endif
  gl_Position = projectionMatrix * mv;
}
