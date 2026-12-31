// windPose.vert.glsl - OAK4 Step C2: the full-screen quad for the wind pose pass.
// Purpose: draw one clip-volume quad so the fragment pass writes one texel per
//   (axis, phase copy). No camera matrices: the quad is PlaneGeometry(2,2), so
//   position.xy is already NDC.
// Inputs: `position` - PlaneGeometry(2,2). Outputs: gl_Position = position.xy.
// Invariants: self-declaring GLSL3 stage (RawShaderMaterial), no shared chunks.
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
