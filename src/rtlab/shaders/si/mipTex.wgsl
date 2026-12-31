// mipTex.wgsl - P4: SI mip.comp on texture arrays. Coverage-weighted 2x2 downsample of the
// uncompressed bake: empty texels do not drag albedo/normal/depth/visibility toward zero.
@group(0) @binding(0) var srcA: texture_2d_array<f32>;
@group(0) @binding(1) var srcB: texture_2d_array<f32>;
@group(0) @binding(2) var srcC: texture_2d_array<f32>;
@group(0) @binding(3) var dstA: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var dstB: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(5) var dstC: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(6) var<uniform> cfg: vec4u; // srcLevel, dstW, dstH, layer

fn octDecode(e: vec2f) -> vec3f {
  var v = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (v.y < 0.0) {
    let p = (vec2f(1.0) - abs(v.zx)) * vec2f(select(-1.0, 1.0, v.x >= 0.0), select(-1.0, 1.0, v.z >= 0.0));
    v = vec3f(p.x, v.y, p.y);
  }
  return normalize(v);
}
fn octEncode(v0: vec3f) -> vec2f {
  let n = v0 / max(abs(v0.x) + abs(v0.y) + abs(v0.z), 1e-8);
  var p = n.xz;
  if (n.y < 0.0) { p = (vec2f(1.0) - abs(p.yx)) * vec2f(select(-1.0, 1.0, p.x >= 0.0), select(-1.0, 1.0, p.y >= 0.0)); }
  return p * 0.5 + 0.5;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.xy;
  if (p.x >= cfg.y || p.y >= cfg.z) { return; }
  let layer = i32(cfg.w);
  let lv = i32(cfg.x);
  var aS = vec4f(0.0); var cS4 = vec4f(0.0); var nS = vec3f(0.0);
  var hS = 0.0; var cS = 0.0;
  for (var i = 0u; i < 4u; i = i + 1u) {
    let q = vec2i(p * 2u + vec2u(i & 1u, i >> 1u));
    let a = textureLoad(srcA, q, layer, lv);
    let b = textureLoad(srcB, q, layer, lv);
    let c = textureLoad(srcC, q, layer, lv);
    let w = b.a;
    cS = cS + w; aS = aS + a * w; cS4 = cS4 + c * w;
    nS = nS + octDecode(b.rg * 2.0 - 1.0) * w;
    hS = hS + b.b * w;
  }
  if (cS < 1e-4) {
    textureStore(dstA, vec2i(p), vec4f(0.0, 0.0, 0.0, 1.0));
    textureStore(dstB, vec2i(p), vec4f(0.0, 0.0, -1.0, 0.0));
    textureStore(dstC, vec2i(p), vec4f(1.0, 0.5, 0.5, 0.5));
    return;
  }
  textureStore(dstA, vec2i(p), aS / cS);
  textureStore(dstB, vec2i(p), vec4f(octEncode(normalize(nS)), hS / cS, cS * 0.25));
  var vis = cS4 / cS;
  vis.y = vis.y * clamp(length(nS) / cS, 0.0, 1.0);
  textureStore(dstC, vec2i(p), vis);
}
