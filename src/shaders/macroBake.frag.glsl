// macroBake.frag.glsl - the bake of lib/macro.glsl's groundMacro().
// Purpose: render the exact compute field once at boot into an RGBA8 target
// (render/materials/macroTexture.ts) so the ground fragment past macroBakeM and
// every grass/veg/forb VERTEX read a texture fetch instead of 8 gNoise calls.
// This is the ONLY writer; consumers sample the texture, so they still agree
// with each other (the invariant lib/macro.glsl guards).
// Inputs: gl_FragCoord - the target pixel; uMacroBake (metres per texel, half
// world M): texel centre i maps to world (i+0.5) * mpp - half; uMacro - the same
// SPLAT_V1.render rows every consumer's groundMacroCalc would use.
// Outputs: outColor = groundMacroCalc + 0.5 (all four channels live in
// -0.5..0.5, so the 0.5 lift makes the RGBA8 encoding lossless in range).
// Invariants: fragCoord space == target texel space, origin bottom-left, which
// is also texture() uv space, so the sample in groundMacroBaked lands on the
// same world point the bake wrote. The field is seed-free (hash22 is
// coordinate-only), so the bake is reproducible across runs and seeds.
// How to change safely: the encoding (+0.5, RGBA8) is mirrored in
// macro.glsl's groundMacroBaked - change both or the field shifts by half a
// texel. RawShaderMaterial gets NO three prefix: keep the explicit float AND
// int precision lines (hash22's uint mixing wraps to garbage without highp
// int, and the whole field silently bakes as zero).
precision highp float;
precision highp int;
#include "lib/macro.glsl"

uniform vec2 uMacroBake; // (worldSizeM / px, worldSizeM / 2)
layout(location = 0) out vec4 outColor;

void main() {
  vec2 world = gl_FragCoord.xy * uMacroBake.x - vec2(uMacroBake.y);
  outColor = vec4(groundMacroCalc(world) + vec4(0.5));
}
