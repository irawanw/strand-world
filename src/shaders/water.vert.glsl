// water.vert.glsl - the sea surface: the vendored camera-centred polar grid,
// displaced by the FFT cascades. PO1 drew this mesh as a flat quad and put the waves
// in the normal only; this is the half where the water actually moves.
//
// Uniforms: uGridScale - camera-height scale on the LOCAL ring radii (the reference's
//   `max(1, |camY| / 2)`, so a camera 40 m up does not spend its near rings on
//   sub-pixel ripples); uCellStep - `2*PI/ANGULAR`, the ring pitch in radians, which
//   times the ring radius is the vertex spacing the band-limit needs; uWaveOuterM -
//   the radius where the geometry's fine ladder ends and its coarse tail starts, and
//   uTailStep - that tail's pitch in the same units, so the band-limit can switch with
//   the vertices instead of shading the tail with waves finer than it holds;
//   uSeaLevel - the mean water line (shared U, written every frame by
//   render/water/waterSurface.ts);
//   uTime - seconds since boot, the wave clock the shore trains need (declared here
//   because lib/shore.glsl reads it and chunks declare only their own uniforms); plus
//   the sea.glsl set (uDisp0..2, uLength, uWaveDamp, uDepthTex, uDepthCentre,
//   uDepthExtent, uWorldDepthTex) and the shore.glsl set (uShore/uTravel + their
//   previous bakes, centres, extent, fade, uShoreWave, uSwellDir).
// Varyings: vWorld - world position of the DISPLACED vertex (metres, +Y up);
//   vView - the same point in VIEW space, which needs for the screen-space
//   normal offset (the direction the surface tilt points on screen, used to push the
//   refraction and planar-reflection samples down-slope); vViewDepth - positive view
//   depth of that vertex (-view.z), the space lib/fog.glsl expects and the water
//   column length divides by the view angle.
// Spaces: `position` is LOCAL metres around the camera (the grid's own frame, y = 0);
//   everything from `xz` on is world.
// Invariants: the mesh's world matrix stays identity - the grid is re-centred in the
//   SHADER by `cameraPosition.xz`, so the wave phase is a function of world XZ and can
//   never swim with the camera. The skirt ring (r > 2*OUTER) is deliberately NOT
//   scaled: it remains one fixed 60 km circle behind the far plane, so the sea has no
//   visible end and no far-plane seam, and past the world border it is the only
//   surface left. The mean height of the displaced surface is still uSeaLevel (the FFT
//   field is zero-mean), so the waterline cannot rise off the beach; near the shore
//   `cascadeDamp` fades the displacement to zero, which is what stops a 300 m swell
//   swimming over the sand. Drawn DoubleSide: the player can stand below the surface
//   (no wading until P7) and the underside must still shade.
//   The shore trains of take over exactly where `cascadeDamp` has removed the swell,
//   and their horizontal push is capped by lib/shore.glsl's shared `pinch` budget, so
//   neighbouring rings can slow down and bunch up but never cross into each other.
// How to change safely: keep `vWorld` world-space (the fragment shader derives the
//   view vector, the wave phase and the fog from it). The lod term
//   `log2(cell * N_TEX / uLength) + 1.0` is the band-limit and the +1 is a bias because
//   a box-filtered mip still leaks past Nyquist - lowering it re-introduces the
//   swimming this task exists to remove, and the gate (two frames 0.5 s apart must
//   differ by > 2 % of the sea pixels, with no shore seam) is what catches that.
//   Geometry and uCellStep are a matched pair: third_party/ultra-water/OceanSurface.ts
//   builds the grid and exports its pitch, its tail ratio (TAIL_STEP) and the radius
//   where the two meet - change the grid and all three uniforms move together.

#include "lib/sea.glsl"

uniform float uGridScale;
uniform float uCellStep;
uniform float uWaveOuterM;
uniform float uTailStep;
uniform float uSeaLevel;
uniform float uTime;

// After the uniform block: shore.glsl reads uTime, and GLSL wants it declared first.
#include "lib/shore.glsl"

varying vec3 vWorld;
varying vec3 vView;
varying float vViewDepth;

void main() {
  vec2 local = position.xz;
  float r = length(local);
  // The skirt is world-fixed (see the header); everything inside follows the camera.
  float scale = r > 6000.0 ? 1.0 : uGridScale;
  vec2 xz = cameraPosition.xz + local * scale;
  // The band-limit: one ring step at radius r is r * uCellStep metres, and a cascade
  // texel is uLength / N_TEX metres, so their ratio is the mip this vertex may read.
  // Past uWaveOuterM the geometry is the coarse tail, so its own pitch is the limit
  // without the switch the tail would sample a mip finer than its vertices.
  float stepF = r > uWaveOuterM ? uTailStep : uCellStep;
  float cell = max(r, 1.0) * stepF * scale;
  vec3 lod = log2(cell * N_TEX / uLength.xyz) + 1.0;
  // The FFT field plus the shore trains: outside the shore window `shoreSample`
  // reports "no coast" and shoreWaves returns zero, so this costs one texture fetch for
  // every vertex that is not near land.
  vec4 sh = shoreSampleVertex(xz);
  vec3 d = waterDisplacement(xz, lod) + shoreWaves(xz, sh).disp;
  vec3 world = vec3(xz.x + d.x, uSeaLevel + d.y, xz.y + d.z);
  vWorld = world;
  vec4 view = viewMatrix * vec4(world, 1.0);
  vView = view.xyz;
  vViewDepth = -view.z;
  gl_Position = projectionMatrix * view;
}
