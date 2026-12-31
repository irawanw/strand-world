// mipgen.wgsl - coverage-preserving 2x2 mip for the premultiplied RGBA impostor atlases.
// All four channels are premultiplied by MSAA coverage. A plain box average erodes thin
// structures (the trunk at 30 m) because a 1-texel-wide surface drops to 0.25 coverage.
// Instead: keep max coverage of the 2x2 block, and reconstruct each channel as
//   out = aMax * (sum(v_i) / sum(a_i))     (unpremultiply, then premultiply by aMax)
// so surface colour/depth is preserved and only coverage fills in. Cell boundaries stay
// aligned because cellPx=320 is divisible by 16.
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;
struct P { w: u32, h: u32, p0: u32, p1: u32 };
@group(0) @binding(2) var<uniform> p: P;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.w || gid.y >= p.h) { return; }
  let base = vec2i(gid.xy) * 2;
  var sum = vec4f(0.0);
  var aMax = 0.0;
  for (var i = 0; i < 4; i++) {
    let v = textureLoad(src, base + vec2i(i & 1, i >> 1), 0);
    sum += v;
    aMax = max(aMax, v.a);
  }
  let wt = sum.a;
  var out = vec4f(0.0);
  if (wt > 1e-4) { out = sum / wt * aMax; } // X5d: coverage-preserving, not box-average
  textureStore(dst, vec2i(gid.xy), out);
}
