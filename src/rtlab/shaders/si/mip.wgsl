// mip.wgsl - P3: SI mip.comp. Coverage-weighted 2x2 downsample of the uncompressed atlas so
// empty texels don't drag covered values toward zero. Inputs/outputs are storage texel arrays
// (a: rgba8 albedo+AO, b: rgba16f oct-normal/depth/coverage, c: rgba8 visibility).
@group(0) @binding(0) var<storage, read> srcA: array<vec4f>;
@group(0) @binding(1) var<storage, read> srcB: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> dstA: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> dstB: array<vec4f>;
@group(0) @binding(4) var<storage, read> srcC: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> dstC: array<vec4f>;
@group(0) @binding(6) var<uniform> sz: vec4u; // srcW, srcH, dstW, dstH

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
  if (p.x >= sz.z || p.y >= sz.w) { return; }
  var aS = vec4f(0.0); var cS4 = vec4f(0.0); var nS = vec3f(0.0);
  var hS = 0.0; var cS = 0.0;
  for (var i = 0u; i < 4u; i = i + 1u) {
    let q = p * 2u + vec2u(i & 1u, i >> 1u);
    let j = q.y * sz.x + q.x;
    let a = srcA[j]; let b = srcB[j]; let c = srcC[j];
    let w = b.w;
    cS = cS + w; aS = aS + a * w; cS4 = cS4 + c * w;
    nS = nS + octDecode(b.xy) * w; hS = hS + b.z * w;
  }
  let o = p.y * sz.z + p.x;
  if (cS < 1e-4) {
    dstA[o] = vec4f(0.0, 0.0, 0.0, 1.0);
    dstB[o] = vec4f(0.0, 0.0, -1.0, 0.0);
    dstC[o] = vec4f(1.0, 0.5, 0.5, 0.5);
    return;
  }
  dstA[o] = aS / cS;
  dstB[o] = vec4f(octEncode(normalize(nS)), hS / cS, cS * 0.25);
  var vis = cS4 / cS;
  vis.y = vis.y * clamp(length(nS) / cS, 0.0, 1.0);
  dstC[o] = vis;
}
