// causticsPass.frag.glsl - the landed area ratio, i.e. the caustic intensity of one
// slice (; port of ultra-water's src/water/Caustics.js FRAG, MIT - see
// THIRD_PARTY_NOTICES.md).
// Purpose: the vertex landed each source cell somewhere in this target; a cell that got
// squeezed by the wave's refraction covers FEWER destination texels, so it must write
// MORE than 1.0 to keep the tile's total energy (and thus the mean multiplier) at 1.
// The screen-space derivative of the source position is exactly that squeeze.
// Inputs: vOld - the UNDISTURBED position in this target's texel space (see the vertex);
// uMask - which channel of this target this slice owns (the deep target holds two).
// Outputs: outColor - the slice's channel, additive (CustomBlending ONE+ONE).
// Invariants: mean 1 by construction, so the terrain multiplies its sun by it; the
// clamp at MAX_RATIO is the firefly guard - a fold is a mathematical singularity and
// its ratio goes to infinity, so energy above 16x is dropped instead of painting a
// white bead.
// How to change safely: MAX_RATIO is the only look knob here (lower = softer, dimmer
// crests). Both targets are MSAA (samples 4 in caustics.ts) because a fold's sliver is
// far thinner than a texel: point-sampled it would hit texel centres only now and then
// and the lines would break into dots.
precision highp float;
uniform vec3 uMask;
in vec2 vOld;
out vec4 outColor;

void main() {
  // raster space is the landed space at one texel per pixel, so the landed area is 1 and
  // the ratio is the undisturbed area (in texels) per pixel
  vec2 a = dFdx(vOld), b = dFdy(vOld);
  outColor = vec4(uMask * min(abs(a.x * b.y - a.y * b.x), 16.0000000), 0.0);
}
