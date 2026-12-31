// postFullscreen.vert.glsl - the CP1.10 composite's full-screen quad.
// Purpose: draw the composite fragment over the whole canvas with one quad, so
// the post pass costs one draw and one fragment per canvas pixel.
// Inputs: `position` - a PlaneGeometry(2,2), so xy is already NDC; `uv` - 0..1
// with v up, which is the scene target's texture space.
// Outputs: gl_Position = position.xy unchanged; vUv = uv.
// Invariants: no matrices on purpose - reading projectionMatrix would tie this
// pass to a camera and a canvas that change size; the quad covers [-1,1] exactly,
// so any shrink leaves the previous frame's pixels at the edge.
// How to change safely: keep the 1:1 texel mapping (the composite samples
// uScene at vUv with a LinearFilter and must not resample).
precision highp float;
in vec3 position;
in vec2 uv;

out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
