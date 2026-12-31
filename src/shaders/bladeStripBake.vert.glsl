// bladeStripBake.vert.glsl - the vertex stage of the CP2.3 boot bake.
// Purpose: put one quad over the whole 256x32 strip target so the fragment stage
//   writes every texel exactly once, before the first frame is ever drawn.
// Inputs: `position` - a PlaneGeometry(2,2), so xy is already NDC; `uv` - 0..1 with
//   v up, which is the strip texture's own space (u along the blade, v across it).
// Outputs: gl_Position = position.xy unchanged; vUv = uv.
// Invariants: GLSL1, like its fragment stage (the bake is a plain ShaderMaterial,
//   NOT the post composite's GLSL3 program - reusing postFullscreen.vert.glsl here
//   failed to link and left the strip black, which is why this file exists); no
//   matrices on purpose, so the bake does not depend on a camera or a canvas size.
// How to change safely: keep the 1:1 texel mapping - the strip's columns are the
//   blade's length, so any resampling would blur the midrib and the veins. Keep the
//   attributes UNDECLARED: three injects `position` and `uv` into a ShaderMaterial,
//   and tools/glsl_check.mjs treats a file that declares `attribute vec3 position`
//   as a self-declaring GLSL3 stage, which `attribute` is not.
precision highp float;

varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
