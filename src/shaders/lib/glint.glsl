// glint.glsl - sun glitter as a finite number of facets, not a smooth lobe.
// Purpose: a GGX lobe answers "on average, a fraction D of the facets here face the
// sun". The pixel actually contains a COUNT of them: the expected number is the facet
// density times the pixel's area times D times the sun's solid angle. Where that
// count is well below one, the highlight must BREAK into individual points - which is
// what glitter is - and where it is large the sea is a smooth mirror. A Poisson draw
// divided by its own mean scales the smooth lobe, so the energy is unchanged on
// average and only its distribution changes. Each cell crossfades between two draws
// every half second, which is what makes the points twinkle instead of freezing.
// Vendored from Humpalumps/Ultra-Water (MIT) - src/water/OceanSurface.js, the FRAG
// glitter block and `poisson()`, at the pin in THIRD_PARTY_NOTICES.md.
//
// Uniforms: none (this folder's rule); `t` is the caller's uTime in seconds.
// Inputs: `xz` the surface point in world metres, `D` the GGX normal-distribution
//   value of THIS pixel, `NoH`/`VoH` the dot products the caller already has, `pxM`
//   the pixel's world footprint in metres (fwidth of XZ), `dist` eye-to-surface
//   metres, `strength` 0..1 (config/water.ts `glint`).
// Output: the multiplier for the smooth specular term. Mean 1 by construction.
// Calibration: FACETS (facets per m^2) and the 6.8e-5 sr sun solid angle are the
// reference's; together they put the smooth/point transition at roughly the pixel
// size where a real facet (about 1 cm on a choppy sea) is sub-pixel. The
// smoothstep(4, 30, dist) keeps the first metres smooth, where a facet would be
// several pixels wide and a Poisson draw would read as noise, not sparkle.
// How to change safely: the hash is a pure function of the cell, so the glitter is
// deterministic for a given (xz, time) - keep it that way or the shot matrix stops
// matching itself.

float glintHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Inverse-CDF Poisson draw. For lam > 6 the normal approximation (mean lam, sd
// sqrt(lam), logit of u scaled by the 1.702 logistic constant) replaces a loop that
// would need as many iterations as there are facets.
float glintPoisson(float lam, float u) {
  if (lam > 6.0) return max(0.0, lam + sqrt(lam) * log(u / (1.0 - u)) / 1.702);
  // one declaration per line: the GLSL->TSL transpiler only makes the LAST name of a
  // multi-declaration a mutable var, so `p` and `F` became constants on WebGPU, the
  // CDF never grew, the loop ran all 14 steps and every glint hit the 300x clamp
  // (the coarse white specks on the WebGPU sea).
  float p = exp(-lam);
  float F = p;
  float n = 0.0;
  for (int k = 0; k < 14; k++) { if (u <= F) break; n += 1.0; p *= lam / n; F += p; }
  return n;
}

float glintScale(
  vec2 xz,
  float t,
  float D,
  float NoH,
  float VoH,
  float pxM,
  float dist,
  float strength
) {
  if (strength <= 0.0) return 1.0;
  const float FACETS = 2e4; // facets per m^2 (the calibration knob)
  float lf = log2(max(pxM, 1e-3)) + 1.0;
  float l0 = floor(lf);
  float per = FACETS * D * NoH * 6.8e-5 / (4.0 * max(VoH, 0.05));
  float m = 0.0;
  // Two octave levels crossfaded by where the pixel footprint sits between them, so
  // the points do not pop when the camera walks.
  for (int j = 0; j < 2; j++) {
    float l = l0 + float(j), sz = exp2(l);
    vec2 cell = floor(xz / sz);
    float lam = per * sz * sz;
    float tt = t * 3.0 + glintHash12(cell + l * 17.17) * 64.0, it = floor(tt);
    float n0 = glintPoisson(lam, clamp(glintHash12(cell * 1.31 + it * 3.7), 1e-4, 0.9999));
    float n1 = glintPoisson(lam, clamp(glintHash12(cell * 1.31 + (it + 1.0) * 3.7), 1e-4, 0.9999));
    m += (j == 0 ? 1.0 - (lf - l0) : lf - l0) * min(mix(n0, n1, smoothstep(0.0, 1.0, tt - it)) / max(lam, 1e-4), 300.0);
  }
  return mix(1.0, m, strength * smoothstep(4.0, 30.0, dist));
}
