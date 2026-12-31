// webgpuLight.wgsl - Cloud Lab light-volume 3D bake in WGSL compute.
// Ported from Cloud Lab bake.glsl light branch (MIT, Copyright (c) 2026 Lovis Odin).
// Module pieces: webgpuCommon + this file. Bindings 1/2 field, 3 output mip 0.

@group(0) @binding(1) var fieldTex: texture_3d<f32>;
@group(0) @binding(2) var fieldSamp: sampler;
@group(0) @binding(3) var outLight: texture_storage_3d<rgba8unorm, write>;

fn densityAt(uv: vec3f, lod: f32) -> f32 {
  return textureSampleLevel(fieldTex, fieldSamp, uv, lod).g;
}

fn sampleLightVolume(v: vec3f) -> vec4f {
  var uv = v;
  let dir = uCommon.sun.xyz / uCommon.span.xyz;
  var tau = 0.0;
  var s = 0.063;
  for (var i = 0; i < 15; i += 1) {
    let lod = max(0.0, f32(i) * 0.28 - 0.8);
    tau += s * densityAt(uv + dir * (0.49 * s), lod);
    if (tau * uCommon.coeff.x > 85.0) { break; }
    uv += dir * s;
    s *= 1.304;
  }
  tau *= uCommon.coeff.x;
  let up = UP / uCommon.span.xyz;
  let cover = 0.31 * densityAt(v + up * 0.11, 1.0) + 0.30 * densityAt(v + up * 0.32, 2.0) +
    0.23 * densityAt(v + up * 0.74, 3.0) + 0.16 * densityAt(v + up * 1.54, 4.0);
  let openSky = exp(-3.8 * cover);
  let mass = densityAt(v, 1.0);
  let reflected = mass * (exp(-0.21 * tau) * 0.67 + 0.33 * exp(-0.047 * tau));
  let side = normalize(vec3f(uCommon.sun.x, 0.001, uCommon.sun.z)) / uCommon.span.xyz;
  let lower = 0.26 * densityAt(v - up * 0.12, 1.0) + 0.28 * densityAt(v - up * 0.29, 2.0) +
    0.24 * densityAt(v + side * 0.38 - up * 0.16, 2.0) +
    0.22 * densityAt(v + side * 0.89 - up * 0.3, 3.0);
  return vec4f(1.0 / (1.0 + 0.24 * tau), openSky, reflected, exp(-4.15 * lower));
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let dims = vec3u(uCommon.grid.xyz);
  if (gid.x >= dims.x || gid.y >= dims.y || gid.z >= dims.z) { return; }
  let uv = (vec3f(gid) + vec3f(0.5)) / vec3f(dims);
  textureStore(outLight, vec3i(gid), sampleLightVolume(uv));
}
