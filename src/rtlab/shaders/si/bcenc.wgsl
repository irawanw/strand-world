// bcenc.wgsl - P3: SI bcenc.comp, one invocation per 4x4 block. Modes: 0 albedo+AO -> BC3,
// 1 normal -> BC5, 2 depth+coverage -> BC5, 3 visibility -> BC3. Uncovered texels are excluded
// from the endpoint fit so silhouette blocks keep precision. Output blocks are u32x4 (16 B).
@group(0) @binding(0) var<storage, read> srcA: array<vec4f>;
@group(0) @binding(1) var<storage, read> srcB: array<vec4f>;
@group(0) @binding(2) var<storage, read> srcC: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> blocks: array<vec4u>;
@group(0) @binding(4) var<uniform> cfg: vec4u; // mode, blocksX, blocksY, offset

fn bc4(v: ptr<function, array<f32, 16>>, valid: ptr<function, array<bool, 16>>) -> vec2u {
  var mn = 1.0; var mx = 0.0; var any = false;
  for (var i = 0u; i < 16u; i = i + 1u) {
    if ((*valid)[i]) { mn = min(mn, (*v)[i]); mx = max(mx, (*v)[i]); any = true; }
  }
  if (!any) { mn = 0.0; mx = 0.0; }
  var e0 = u32(round(clamp(mx, 0.0, 1.0) * 255.0));
  var e1 = u32(round(clamp(mn, 0.0, 1.0) * 255.0));
  if (e0 == e1) { if (e0 < 255u) { e0 = e0 + 1u; } else { e1 = e1 - 1u; } }
  let f0 = f32(e0) / 255.0; let f1 = f32(e1) / 255.0;
  var lo = e0; var hi = e1 << 8u;
  for (var i = 0u; i < 16u; i = i + 1u) {
    let t = clamp(((*v)[i] - f1) / (f0 - f1), 0.0, 1.0) * 7.0;
    let p = u32(round(t));
    let idx = select(select(8u - p, 0u, p == 7u), 1u, p == 0u);
    lo = lo | (idx << (16u + 3u * i));
    // high 16 bits of the 64-bit word: shift wraps after bit 32
    if (16u + 3u * i >= 32u) { hi = hi | (idx << (16u + 3u * i - 32u)); }
  }
  return vec2u(lo, hi);
}
fn pack565(c: vec3f) -> u32 {
  let q = vec3u(round(clamp(c, vec3f(0.0), vec3f(1.0)) * vec3f(31.0, 63.0, 31.0)));
  return (q.x << 11u) | (q.y << 5u) | q.z;
}
fn unpack565(p: u32) -> vec3f {
  return vec3f(f32((p >> 11u) & 31u) / 31.0, f32((p >> 5u) & 63u) / 63.0, f32(p & 31u) / 31.0);
}
fn bc1(c: ptr<function, array<vec3f, 16>>, valid: ptr<function, array<bool, 16>>) -> vec2u {
  var mn = vec3f(1.0); var mx = vec3f(0.0); var any = false;
  for (var i = 0u; i < 16u; i = i + 1u) {
    if ((*valid)[i]) { mn = min(mn, (*c)[i]); mx = max(mx, (*c)[i]); any = true; }
  }
  if (!any) { mn = vec3f(0.0); mx = vec3f(0.0); }
  let inset = (mx - mn) / 16.0;
  let a = pack565(mx - inset); let b = pack565(mn + inset);
  let p0 = unpack565(a); let p1 = unpack565(b);
  var pal: array<vec3f, 4>;
  pal[0] = p0; pal[1] = p1; pal[2] = (2.0 * p0 + p1) / 3.0; pal[3] = (p0 + 2.0 * p1) / 3.0;
  var idx = 0u;
  for (var i = 0u; i < 16u; i = i + 1u) {
    var best = 0u; var bd = 1e9;
    for (var k = 0u; k < 4u; k = k + 1u) {
      let dd = dot((*c)[i] - pal[k], (*c)[i] - pal[k]);
      if (dd < bd) { bd = dd; best = k; }
    }
    idx = idx | (best << (2u * i));
  }
  return vec2u(a | (b << 16u), idx);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let blk = gid.xy;
  if (blk.x >= cfg.y || blk.y >= cfg.z) { return; }
  let base = vec2i(blk) * 4;
  var ch0: array<f32, 16>; var ch1: array<f32, 16>;
  var col: array<vec3f, 16>; var valid: array<bool, 16>; var all16: array<bool, 16>;
  for (var i = 0u; i < 16u; i = i + 1u) {
    all16[i] = true;
    let p = base + vec2i(i32(i & 3u), i32(i >> 2u));
    let j = u32(p.y) * cfg.y * 4u + u32(p.x);
    if (cfg.x == 0u) {
      let a = srcA[j]; col[i] = a.rgb; ch0[i] = a.a; valid[i] = srcB[j].w > 0.0;
    } else if (cfg.x == 1u) {
      let b = srcB[j]; ch0[i] = b.x * 0.5 + 0.5; ch1[i] = b.y * 0.5 + 0.5; valid[i] = b.w > 0.0;
    } else if (cfg.x == 2u) {
      let b = srcB[j]; ch0[i] = clamp(b.z * 0.5 + 0.5, 0.0, 1.0); ch1[i] = b.w; valid[i] = b.w > 0.0;
    } else {
      let v = srcC[j]; col[i] = v.yzw; ch0[i] = v.x; valid[i] = true;
    }
  }
  var lo: vec2u; var hi: vec2u;
  if (cfg.x == 1u || cfg.x == 2u) {
    lo = bc4(&ch0, &valid);
    if (cfg.x == 2u) { hi = bc4(&ch1, &all16); } else { hi = bc4(&ch1, &valid); }
  } else {
    lo = bc4(&ch0, &valid);
    hi = bc1(&col, &valid);
  }
  blocks[cfg.w + blk.y * cfg.y + blk.x] = vec4u(lo, hi);
}
