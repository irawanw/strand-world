// postComposite.frag.glsl - CP1.10: the one composite pass between the scene
// target and the canvas - bloom in, grade, exposure, ACES, sRGB (the grade
// arrived in CP1.12, in the slot this file always reserved for it).
// Purpose: with the post pass armed the materials stop tone-mapping (the
// renderer is on NoToneMapping) and write LINEAR into a half-float target, so
// highlights survive to be tone-mapped once, at the end, for every pixel of the
// frame including the blends. This file is the whole of that "once".
// Inputs: uScene - the half-float scene target (linear, NoColorSpace);
// uBloom - the bloom chain's finest level (linear, thresholded, blurred; bound to
// uScene itself when the chain is disarmed); uBloomStrength - 0 when disarmed,
// else REAL_V1.post.bloom.strength; uExposure - the rig's exposure times
// REAL_V1.post.exposure (composed on the CPU so the config knob cannot be
// forgotten here); vUv - the canvas texel.
// Outputs: outColor - ACES-tonemapped, sRGB-encoded, alpha 1 (the canvas has no
// alpha: the renderer is created with alpha false).
// Invariants:
// - The curve is post/tonemap.glsl's, copied from three r186, because every
//   accepted realism plate was shot through three's per-material chunk. The gate
//   is mean |difference| <= 2/255 against that plate: this pass must be a move,
//   not a new look.
// - The target is read as LINEAR (its texture colorSpace stays NoColorSpace);
//   encoding is this file's job and this file's only - doing it in the materials
//   too is the double-encode that makes the frame look washed out.
// - Bloom is ADDED BEFORE the curve, in linear light. After ACES it would sit on
//   top of the sun as white scum instead of glowing out of it, and it would be
//   encoded a second time. With uBloomStrength 0 the frame is byte-identical to
//   the CP1.10 plate.
// - The grade runs AFTER bloom and BEFORE exposure/ACES, on linear scene values
//   (post/grade.glsl): its windows are linear thresholds, and grading a code the
//   curve has already crushed cools the sun. With uGradeOn 0 the frame is
//   byte-identical to CP1.11b - the kill mixes grade() out rather than zeroing
//   its knobs, because grade() is only neutral for non-negative input.
// - RawShaderMaterial + GLSL3: explicit precision, explicit `out`, texture().
// How to change safely: anything added here runs at canvas resolution over every
// pixel - check the r:post budget (1.2 ms for the whole post pass with the bloom
// chain and the grade, 1920x1080 default quality on a 3060) after changing.
precision highp float;
precision highp sampler2D;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uExposure;
// CP1.12 grade (REAL_V1.post.grade, pushed by postSystem.ts). uGradeOn is 0 when
// the grade is killed (`?rk=GRADE`) or live, and then grade() is not merely
// weighted 0 - it is mixed out, because grade() is only identity at its neutral
// values for NON-NEGATIVE input and the target can hold a negative texel.
uniform float uGradeOn;
uniform float uGradeContrast;
uniform float uGradeSaturation;
uniform vec3 uGradeShadowTint;
uniform float uGradeShadowTintLo;
uniform float uGradeShadowTintHi;
uniform float uGradeHighlightDesat;
uniform float uGradeGreenHueDeg;

in vec2 vUv;
layout(location = 0) out vec4 outColor;

#if defined(REAL_DBG_LITTERATLAS)
// RL3 CP3.3 `?dbg=litteratlas`: the litter atlas plate, drawn instead of the frame. Nothing
// draws the atlas yet - CP3.4 places the cards - so this sampler is the only way to
// photograph it, and the review picture is a plate of it. Declared inside the guard: no
// other program, and no live composite, carries the sampler at all.
uniform sampler2D uLitterAtlas;
#endif

#include "post/tonemap.glsl"
#include "post/grade.glsl"

void main() {
  // Half float tops out at 65504, and a pixel past it makes acesFilmic Inf/Inf =
  // NaN, which prints black. min() before the curve catches the scene target's own
  // overflow; identity for every finite pixel, so the accepted plates do not move.
  // CP1.11c: min() does NOT catch NaN - the comparison is false, so min hands back
  // the clamp and a broken pixel walks in as a full-brightness white one and gets
  // spread by the bloom it just came through. Reject non-finite first.
#if defined(REAL_DBG_LITTERATLAS)
  // The plate stores LINEAR albedo (Recipe H2: no tone mapping in the bake), so it goes
  // through the same encode every other pixel of this pass gets - otherwise the review
  // picture is a dark, curve-less version of what CP3.4 will actually draw.
  outColor = vec4(linearToSrgb(texture(uLitterAtlas, vUv).rgb), 1.0);
  return;
#endif
  vec3 raw = texture(uScene, vUv).rgb;
#if defined(REAL_DBG_NAN)
  // CP1.11d `?dbg=nan`: SHOW the broken pixel instead of hiding it. The zeroing below is
  // what turns a non-finite pixel into a black one on an 8-bit canvas, which makes "is
  // this pixel a NaN or just dark?" unanswerable from a normal plate. Painted before it,
  // so the view reports the pixel the shipped path is about to swallow. Compiled only
  // when the URL asks (debug/kills.ts `nanPaintDefines`).
  if (any(isnan(raw)) || any(isinf(raw))) {
    outColor = vec4(1.0, 0.0, 1.0, 1.0);
    return;
  }
#endif
  vec3 hdr = min(any(isnan(raw)) || any(isinf(raw)) ? vec3(0.0) : raw, vec3(65000.0));
  vec3 lit = hdr + texture(uBloom, vUv).rgb * uBloomStrength;
  lit = mix(lit, grade(lit, uGradeContrast, uGradeSaturation, uGradeShadowTint,
                       uGradeShadowTintLo, uGradeShadowTintHi,
                       uGradeHighlightDesat, uGradeGreenHueDeg), uGradeOn);
  outColor = vec4(linearToSrgb(acesFilmic(lit, uExposure)), 1.0);
}
