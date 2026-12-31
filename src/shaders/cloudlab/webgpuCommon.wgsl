// webgpuCommon.wgsl - shared WGSL constants, params and helpers for Cloud Lab.
// Ported from Cloud Lab volume.glsl (MIT, Copyright (c) 2026 Lovis Odin).
// Included first in every compute module; binding 0 is the per-pass Common block.

struct Common {
  span: vec4f,
  origin: vec4f,
  offset: vec4f,
  sun: vec4f,
  coeff: vec4f, // extinction, erosion, kind, 0
  grid: vec4f,  // current volume dims xyz, 0
};

struct Trace {
  resolution: vec4f, // width, height, 0, 0
  eye: vec4f,
  direct: vec4f,
  sky: vec4f,
  bounce: vec4f,
  astroSun: vec4f,
  skyParams: vec4f,
  skyTune: vec4f,
  timing: vec4f, // seconds, scattering, haze, quality
  flow: vec4f,   // shear, lift, swirl, 0
  moon: vec4f,   // skyMoon, 0, 0, 0
};

@group(0) @binding(0) var<uniform> uCommon: Common;

const UP = vec3f(0.0, 1.0, 0.0);

fn sat(v: f32) -> f32 {
  return clamp(v, 0.0, 1.0);
}

/** smoothstep with the GLSL edge order (edge0 may exceed edge1). */
fn sstep(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn blanket() -> bool {
  let k = uCommon.coeff.z;
  return k == 5.0 || k == 7.0;
}

fn textureStrength() -> f32 {
  let k = uCommon.coeff.z;
  if (k == 3.0) { return 0.132; }
  if (k == 2.0) { return 0.55; }
  if (k == 4.0) { return 0.305; }
  return 1.0;
}

fn coord(p: vec3f) -> vec3f {
  return (p - uCommon.origin.xyz) / uCommon.span.xyz + vec3f(0.5);
}

fn world(uv: vec3f) -> vec3f {
  return (uv - vec3f(0.5)) * uCommon.span.xyz + uCommon.origin.xyz;
}

fn mask(v: f32) -> f32 {
  return sstep(-0.018, 0.181, v);
}

fn cell(a: vec4f) -> f32 {
  return dot(a.gba, vec3f(0.64, 0.265, 0.095)) - 0.485;
}

fn forwardPhase(mu: f32, g: f32) -> f32 {
  let d = 1.0 + g * g - 2.0 * g * mu;
  return (1.0 - g * g) / (d * sqrt(d));
}
