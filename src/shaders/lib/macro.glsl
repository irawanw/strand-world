// macro.glsl - the ground's MACRO colour field, in one copy, because two things
// have to agree on it: the terrain shading (lib/ground.glsl) and anything that
// grows out of the ground and must wear its colour (grass.vert.glsl, PV-b Q1 -
// grass is a plant, not soil, so its palette follows the same dry/wet and
// brightness-swing field the ground is shaded with, not the albedo average).
//
// Depends on lib/hash.glsl (hash22), which it includes itself.
//
// groundMacro(xz) -> vec4:
//   x  f    the domain-warped 5-octave fbm, normalised and centred (-0.5 .. 0.5):
//           the 50-300 m brightness swing, aperiodic so a distant slope is a
//           patchwork rather than one flat wash.
//   y  dry  the separate slow field, -0.5 .. 0.5: warm/straw at +, dark peat-green
//           at -, the way moorland reads from a hill.
//   zw warp the domain warp that produced f. lib/ground.glsl reuses it for the
//           fwidth-limited fine grain; that part cannot live here because fwidth
//           is fragment-only and the grass palette runs in the vertex stage.
//
// Invariant: every consumer must read the SAME field, or a grass patch would not
// line up with the ground's dry patch - which is the whole point of sharing it.
//
// How to change safely: re-shoot the ground gate (vista, ground_close_*) AND
// veg_walk in the same commit. Changing the octaves moves both, and a change that
// only looks at one of them will "fix" the ground by breaking the grass.

#ifndef STRAND_MACRO_GLSL
#define STRAND_MACRO_GLSL

#include "lib/hash.glsl"

uniform vec3 uMacro; // strength, long period M, short period M
// The SAME field baked once at boot (render/materials/macroTexture.ts).
// uMacroBakeM 0 = OFF: every consumer computes (the byte-identical compute
// path, `?macro=0` forces it for A/B). > 0: vertices sample the texture, the
// ground fragment computes up to uMacroBakeM metres and samples past it.
// The texture stores groundMacro + 0.5 as RGBA8 (all four channels live in
// -0.5..0.5), linear-filtered, worldSizeM across sizePx, texel centres on
// (i+0.5)/sizePx. Quantized by design - the golden gate shows a far-vista
// strip, the near field stays byte-clean.
uniform sampler2D uMacroTex; // baked groundMacro + 0.5 (see macroTexture.ts)
uniform vec2 uMacroTexCfg;   // (1 / worldSizeM, 0.5) - world -> uv
uniform float uMacroBakeM;   // 0 = OFF; > 0 = ground switch distance (m)
// The dry field's lush->straw ramp, in dry-field units (-0.5 .. 0.5). Both
// consumers need the SAME endpoints - ground.glsl's under-tint and the blade
// palette - or a blade would go straw while the gap under it is still lush.
uniform vec2 uDryRamp;

// Smooth value noise on hash22 (Perlin's lattice with a
// smoothstep instead of a quintic). The macro colour swing wants a NON-periodic
// patch, which is what the biomeShift sines are not: they are lattices, so the
// colour repeats on a grid and the eye finds it at 200 m.
float gNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 a = hash22(i);
  vec2 b = hash22(i + vec2(1.0, 0.0));
  vec2 c = hash22(i + vec2(0.0, 1.0));
  vec2 d = hash22(i + vec2(1.0, 1.0));
  return mix(mix(a.x, b.x, f.x), mix(c.x, d.x, f.x), f.y);
}

vec4 groundMacroCalc(vec2 xz) {
  vec2 q = xz / max(uMacro.y, 1.0);
  vec2 warp = vec2(gNoise(q * 0.7 + 5.2), gNoise(q * 0.7 + 11.9)) - 0.5;
  q += warp * 1.6;
  float f = 0.0;
  float amp = 0.5;
  float tot = 0.0;
  for (int o = 0; o < 5; o++) {
    f += gNoise(q) * amp;
    tot += amp;
    q = mat2(1.6, 1.2, -1.2, 1.6) * q + 3.7;
    amp *= 0.55;
  }
  // A separate slow field for dry/wet: reusing f would tie the hue to the
  // brightness, and a bright patch is not necessarily a dry one.
  float dry = gNoise(xz / max(uMacro.z * 4.0, 1.0) + 23.1) - 0.5;
  return vec4(f / tot - 0.5, dry, warp);
}

// Sampled twin of groundMacroCalc from the boot bake. The bake shader is the
// ONLY writer and runs this same GLSL, so the texture is the same field up to
// RGBA8 quantization (~0.4 % of a channel) and bilinear filtering; every
// consumer reads the texture, so ground and blades still agree with each
// other - the invariant that matters.
vec4 groundMacroBaked(vec2 xz) {
  return texture(uMacroTex, xz * uMacroTexCfg.x + uMacroTexCfg.y).xyzw - 0.5;
}

// Vertex entry (grass/veg/forb): the field is a colour lookup there, so the
// quantized sample is free of the artefacts a fragment would show. With the
// bake OFF (uMacroBakeM = 0, the `?macro=0` arm) this computes
// and stays byte-identical to the compute twin.
vec4 groundMacro(vec2 xz) {
  if (uMacroBakeM > 0.0) return groundMacroBaked(xz);
  return groundMacroCalc(xz);
}

// Ground-fragment entry: compute inside the switch distance (the fwidth fine
// grain and the near field must stay exact), sample past it, where one texel
// is far under a pixel. viewZ is metres from the camera, positive.
vec4 groundMacroView(vec2 xz, float viewZ) {
  if (uMacroBakeM > 0.0 && viewZ > uMacroBakeM) return groundMacroBaked(xz);
  return groundMacroCalc(xz);
}

#endif
