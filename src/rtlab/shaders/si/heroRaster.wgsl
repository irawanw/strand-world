
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
struct Globals { camPos: vec4f, camRight: vec4f, camUp: vec4f, camFwd: vec4f };
@group(0) @binding(0) var<storage, read> otris: array<vec4f>;
@group(0) @binding(1) var<storage, read> instances: array<Inst>;
@group(0) @binding(2) var<storage, read> list: array<u32>;
@group(0) @binding(3) var<uniform> g: Globals;
@group(0) @binding(4) var<uniform> visCfg: vec4f;  // x = jitter.u, y = jitter.v
@group(0) @binding(5) var<uniform> visCfg2: vec4f; // x = W, y = H
@group(0) @binding(6) var<uniform> fadeCfg: vec4f; // x = fade a, y = frame
@group(0) @binding(7) var rankTex: texture_2d<u32>;
@group(0) @binding(8) var<uniform> leafCfgU: vec4u; // k, leafMesh, rankTexW, nRows
@group(0) @binding(9) var<uniform> leafCfgF: vec4f; // leaf centre xyz
@group(0) @binding(10) var<storage, read> visMeta: array<u32>; // per vertex: (group<<2)|level or 0xffffffff
@group(0) @binding(11) var<storage, read> woodLodX: array<f32>; // MS2b: [tree*nGroups + group] continuous level x
@group(0) @binding(12) var<uniform> treeFade: array<vec4f, 4>; // MS2F: 16 slot fades, s = copy*4 + tree
fn tf(s: u32) -> f32 { return treeFade[s >> 2u][s & 3u]; }

fn leafScale(rank: u32, d: f32) -> f32 {
  if (rank >= 0xffffffffu) { return 1.0; }
  var lam: f32;
  if (leafCfgU.x != 0xffffffffu) { lam = f32(leafCfgU.x); }
  else { lam = clamp(log2(max(d, 1e-4) * 0.25), 0.0, 4.0); }
  let k0 = u32(floor(lam));
  let f = lam - f32(k0);
  let b = sqrt(exp2(f32(k0 + 1u)) / (1.0 + (1.0 - f) * (1.0 - f)));
  if (rank < k0) { return 0.0; }
  if (rank == k0) { let s = b * (1.0 - f); return select(0.0, s, s >= 0.01); }
  return b;
}
fn leafRank(ix: u32, tex: texture_2d<u32>, tw: u32) -> u32 {
  return textureLoad(tex, vec2i(i32(ix % tw), i32(ix / tw)), 0).x;
}
fn leafScaledPos(p: vec3f, centre: vec3f, s: f32) -> vec3f { return centre + s * (p - centre); }
struct VO { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) id: vec2u, @location(1) @interpolate(flat) vMeta: u32, @location(2) @interpolate(flat) tree: u32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  // MS2F.2: the cull packs copy in the high nibble; the slot index is copy*4 + lab-tree variant.
  let copy = list[ii] >> 28u; let ix = list[ii] & 0x0fffffffu;
  let inst = slottedInst(instances[ix], copy);
  let rk = leafRank(ix, rankTex, leafCfgU.z);
  let pw = (inst.otw * vec4f(otris[vi].xyz, 1.0)).xyz;
  let cw = (inst.otw * vec4f(leafCfgF.xyz, 1.0)).xyz;
  let dl = select(distance(g.camPos.xyz, cw) + leafCfgF.w, leafCfgF.w, leafCfgU.w != 0u);
  let scl = leafScale(rk, dl);
  let p = leafScaledPos(pw, cw, scl);
  // R2: shared camera-relative pinhole (camera.wgsl) + the same visCfg jitter as before.
  var clip = pinhole(p);
  let jx = visCfg.y; let jy = visCfg.z;
  clip.x = clip.x + (jx - 0.5) * 2.0 / visCfg2.x;
  clip.y = clip.y + (jy - 0.5) * 2.0 / visCfg2.y;
  var o: VO;
  o.pos = clip;
  let slot = copy * 4u + inst.mi.z; // 0..15; K=1 gives the lab-tree variant (bit-exact)
  o.id = vec2u((ix + 1u) | (slot << 28u), vi / 3u);
  o.vMeta = visMeta[vi];
  o.tree = slot; // per-slot fade / wood level
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec2u {
  let h = fadeHash(vec2u(i.pos.xy), u32(fadeCfg.y));
  if (i.vMeta == 0xffffffffu) { if (h >= tf(i.tree)) { discard; } } // MS2b: per-tree a
  else {
    // N1b: complementary dither between the two levels straddling x. p sums to 1 over levels,
    // so every pixel is drawn by exactly one level (no cracks, no pops).
    let gid = i.vMeta >> 2u; let lev = f32(i.vMeta & 3u);
    let x = woodLodX[i.tree * u32(visCfg2.z) + gid]; let base = floor(x); let fr = x - base;
    var p = 0.0;
    if (lev == base) { p = 1.0 - fr; }
    else if (lev == base + 1.0) { p = fr; }
    if (h >= p) { discard; }
  }
  return i.id;
}