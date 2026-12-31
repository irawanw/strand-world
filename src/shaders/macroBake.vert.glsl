// macroBake.vert.glsl - the full-screen triangle for the macro-field bake.
// Purpose: cover the bake target once so macroBake.frag.glsl evaluates the macro
// field at every texel centre. No varyings: the fragment works from gl_FragCoord.
// Inputs: `position` - the NDC triangle (-1..3).
// Outputs: gl_Position in the target's NDC.
// Invariants: the triangle is drawn with depthTest off and frustumCulled off; the
// target's texel grid IS the world grid (see uMacroBake in the fragment).
// How to change safely: keep the triangle covering [-1,1] exactly; any shrink
// leaves stale texels in the bake.
precision highp float;
in vec3 position;

void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
