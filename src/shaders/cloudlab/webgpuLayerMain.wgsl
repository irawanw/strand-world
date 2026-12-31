// Purpose: the equirect sky-map compute entry point, split out of
// webgpuLayer.wgsl so the trace functions (advect, boundary, scatter,
// intersect, integrate) can be included by BOTH the map pass and the screen
// pass (webgpuScreen.wgsl). The map call passes tMaxKm = 1e9 (no limit),
// keeping the map's output byte-identical to the pre-split shader.
// Inputs: bindings from webgpuTraceBind (uTrace, mapOut).
// Outputs: rgba16float upper-hemisphere equirect map, rgb premultiplied
// radiance, a transmittance alpha.
// Invariants: resolution.zw = rowStart, rowCount band; same direction mapping
// as cloudLabUV() in lib/clouds.glsl. How to change safely: keep the map's
// look math in webgpuLayer.wgsl; only the per-pixel entry point lives here.

@group(0) @binding(11) var detailTex: texture_3d<f32>;
@group(0) @binding(12) var detailSamp: sampler;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let res = uTrace.resolution.xy;
  let row0 = uTrace.resolution.z;
  let rowCount = uTrace.resolution.w;
  if (f32(gid.x) >= res.x || f32(gid.y) >= rowCount) { return; }
  let outPix = vec2i(i32(gid.x), i32(row0) + i32(gid.y));
  let frag = vec2f(f32(gid.x) + 0.5, row0 + f32(gid.y) + 0.5);
  let uv = frag / res;
  let az = (uv.x - 0.5) * 6.283185307179586;
  let el = uv.y * 1.5707963267948966;
  let ce = cos(el);
  let rd = vec3f(sin(az) * ce, sin(el), cos(az) * ce);
  if (rd.y <= 0.0) {
    textureStore(mapOut, outPix, vec4f(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let mu = clamp(dot(rd, uCommon.sun.xyz), -1.0, 1.0);
  let air = skyAir(rd, uTrace.astroSun.xyz);
  let jitter = fract(52.9829189 * fract(dot(frag, vec2f(0.06711056, 0.00583715))));
  let out = integrate(rd, mu, jitter, air, 1e9);
  textureStore(mapOut, outPix, out.col);
}
