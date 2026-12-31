// tonemap.glsl - the CP1.10 tone curve: ACES filmic and the sRGB encode, in one
// place so the post composite (postComposite.frag.glsl) and a future per-material
// path can never drift apart.
// Purpose: with the post pass armed the scene renders LINEAR into a half-float
// target and this chunk is the only tone curve in the frame. It must reproduce
// three's ACESFilmicToneMapping exactly - the checkpoint's gate is "the same
// curve within 2/255", and every accepted realism plate so far was shot through
// three's own chunk, so a prettier curve here would read as a regression.
// Inputs: acesFilmic(c, exposure) - linear colour and the rig's exposure;
// linearToSrgb(c) - display-linear colour in 0..1.
// Outputs: display-referred colour, saturated to 0..1 (ACES) / encoded (sRGB).
// Invariants:
// - The matrices, the fit constants and the 1/0.6 exposure scale are copied from
//   three r186 `tonemapping_pars_fragment.glsl.js` (MIT, credited in
//   THIRD_PARTY_NOTICES.md). r186's ACESInputMat differs from older three
//   releases (0.90834/0.13383/0.01566/0.83777, not 0.91238/0.10900/...): copying
//   an older table shifts the mids by a few 1/255 and fails the gate.
// - GLSL mat3 literals are COLUMN-major, exactly as three writes them; the CPU
//   twin in render/post/postSystem.test.ts multiplies the same numbers by row.
// - acesFilmic multiplies the exposure INSIDE the curve (three does the same),
//   so a caller must not pre-multiply.
// How to change safely: change the CPU twin and re-pin its three values in the
// same commit; both are checked against the gate plate, not against each other.
#ifndef STRAND_TONEMAP_GLSL
#define STRAND_TONEMAP_GLSL

// three: source https://github.com/selfshadow/ltc_code (BSD-style, see THIRD_PARTY_NOTICES.md) - the RRT+ODT fit.
vec3 rrtOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

// three's ACESFilmicToneMapping, exposure included (see the chunk's note: the
// 1/0.6 scale is three's brighter viewing environment, #19621).
vec3 acesFilmic(vec3 color, float exposure) {
  const mat3 acesInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 acesOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  vec3 c = color * (exposure / 0.6);
  c = acesInputMat * c;
  c = rrtOdtFit(c);
  c = acesOutputMat * c;
  return clamp(c, 0.0, 1.0);
}

// three's sRGBTransferOETF (colorspace_fragment / linearToOutputTexel for an
// sRGB canvas), written here because this pass is a RawShaderMaterial and gets
// no three prefix. Same constants, same branch, so the encode is bit-for-bit the
// one the materials do on the canvas today.
vec3 linearToSrgb(vec3 v) {
  return mix(pow(v, vec3(0.41666)) * 1.055 - vec3(0.055), v * 12.92,
    vec3(lessThanEqual(v, vec3(0.0031308))));
}

#endif
