// skyDome.vert.glsl - the dome's vertex stage.
// Purpose: turn a sphere around the eye into a full-screen direction field.
// Uniforms: none of its own; the three.js matrices (modelViewMatrix,
//   projectionMatrix) place the dome, which skyDome.ts moves onto the eye.
// Varyings: vDir - the object-space position, which on a centred sphere IS the
//   view ray direction; translation never enters it, so moving the dome with the
//   camera cannot skew the sky.
// Spaces: object for vDir; clip for gl_Position, with z pinned to w so the dome
//   always sits on the far plane (the three.js Sky trick) and its radius of
//   100 m never matters.

varying vec3 vDir;

void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.z = gl_Position.w;
}
