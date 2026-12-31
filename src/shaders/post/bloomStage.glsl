// bloomStage.glsl - the preamble every full-screen bloom stage shares.
// Purpose: prefilter, down and up are the same shape - one quad, one source
// texture, one texel step - so the boilerplate lives here once and the three
// entry shaders (shaders/bloomPrefilter.frag.glsl, bloomDown.frag.glsl,
// bloomUp.frag.glsl) carry only what differs between them.
// Inputs: none - it declares, it does not compute.
// Outputs: precision for float and sampler2D, uSrc, uTexel, vUv, outColor.
// Invariants:
// - RawShaderMaterial gets no three prefix, so the precision statements are this
//   file's job; a sampler2D without one is a compile error on ANGLE.
// - `uTexel` is always 1 over the size of the texture the stage READS, so a kernel
//   written in texels means the same thing in every stage; the up pass multiplies it
//   by `post.bloom.radius`. Each entry shader says which, and the CPU
//   (render/post/postSystem.ts) is the only writer.
// - Guarded, so a stage may include it twice (through another chunk) without a
//   redefinition.
// How to change safely: anything added here lands in every bloom stage at once,
// including its cost. A uniform only one stage wants belongs in that stage.

#ifndef STRAND_BLOOM_STAGE_GLSL
#define STRAND_BLOOM_STAGE_GLSL

precision highp float;
precision highp sampler2D;

uniform sampler2D uSrc;
uniform vec2 uTexel;

in vec2 vUv;
layout(location = 0) out vec4 outColor;

#endif
