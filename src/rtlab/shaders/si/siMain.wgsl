override SELF_BIAS: f32 = 0.0; // impostor shadow-ray self bias, fraction of R (user 11-21 trunk fix)
// siMain.wgsl - P2: SmartImposter's main.rgen + tri.rchit (untextured branches) in ONE
// compute kernel, on the P1 two-level BVH. Mesh path only (--lod 400). No water, no globe.
// SI code/order/constants are kept verbatim; the only lowering is the RADV-style inline
// traversal from P1. Globals layout is the 16-vec4 GlobalsUBO from globals.glsl.
struct Node { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };
struct Box  { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
struct Res  { t: f32, inst: u32, prim: u32, kind: u32, dbg: u32 };
struct P    { count: u32, shadow: u32, wg: u32, tlasBoxBase: u32 };
struct Globals {
  camPos: vec4f, camRight: vec4f, camUp: vec4f, camFwd: vec4f,
  sunDir: vec4f, params: vec4f, iparams: vec4u, lodParams: vec4f,
  prevPos: vec4f, prevRight: vec4f, prevUp: vec4f, prevFwd: vec4f,
  extra: vec4f, planet: vec4f,
  // FS3: host light rig (game). hostKey.w = 1 only in module mode; the SI page writes
  // zeros here and keeps the original constants below, so its plates stay bit-identical.
  hostKey: vec4f, hostSky: vec4f, hostGround: vec4f
};

@group(0) @binding(1) var<storage, read_write> outImg: array<vec4f>; // linear HDR accumulation
struct GNode { lmin: vec4f, lmax: vec4f, rmin: vec4f, rmax: vec4f };
@group(0) @binding(2) var<storage, read> cwB: array<vec4f>; // BLAS CWBVH nodes (5 vec4 each)
@group(0) @binding(3) var<storage, read> boxes: array<Box>;      // BLAS boxes + TLAS boxes at base
@group(0) @binding(4) var<storage, read> otris: array<vec4f>; // ordered v0,v1,v2 (v0.w = tri id)
@group(0) @binding(5) var<storage, read> indices: array<u32>;
@group(0) @binding(6) var<storage, read> instances: array<Inst>;
@group(0) @binding(7) var<storage, read> meshInfo: array<u32>;
@group(0) @binding(8) var<storage, read> cwT: array<vec4f>; // TLAS CWBVH nodes
@group(0) @binding(9) var<uniform> g: Globals;
@group(0) @binding(10) var<storage, read> seeds: array<u32>;    // SI tree seed per instance
@group(0) @binding(11) var<uniform> sz: vec4u;                   // W, H, leafMeshIx, unused
@group(0) @binding(12) var<storage, read> nrms: array<vec4f>; // xyz normal, w = SI leafId
@group(0) @binding(14) var<uniform> info: vec4u; // x = SI static instance count
// P5 TAA path: binding 21 selects per-frame HDR output (curTex) instead of the legacy bAcc sum.
@group(0) @binding(21) var<uniform> p5Mode: vec4u;
@group(0) @binding(22) var curTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(30) var heroVis: texture_2d<u32>; // raster hero (instance+1, ordered tri)
// C0.5: x = hero first part index in the global instances[] (raster accel compacts it to 0).
@group(0) @binding(35) var<uniform> heroId: vec4f;
// MS1: one sun-shadow layer per tree (4), all rendered ONCE at load. A shaded surface
// samples the layer + VP of the tree it belongs to (mesh hit) or the active slot tree (ground).
@group(0) @binding(31) var sunShadowMap: texture_depth_2d_array;
@group(0) @binding(32) var sunShadowSamp: sampler_comparison;
@group(0) @binding(33) var<uniform> sunVPs: array<mat4x4f, 6>;
// MS2F: per-slot mesh fade weight a. 16 slots = 4 vec4s; s = copy*4 + lab-tree variant.
@group(0) @binding(41) var<uniform> treeFade: array<vec4f, 4>;
fn tf(s: u32) -> f32 { return treeFade[s >> 2u][s & 3u]; }
// F2a: forest vis matte from the 2-target raster pass. The FS already marched this tree, so
// the compute side only re-samples the atlas (no TLAS traversal) to recover its shading.
override FOREST_ON: bool = false;
@group(0) @binding(42) var forestIdTex: texture_2d<u32>;
@group(0) @binding(43) var forestTTex: texture_2d<f32>;
fn treeFadeMax() -> f32 {
  var m = 0.0;
  for (var s = 0u; s < 4u; s++) { m = max(m, tf(s)); }
  return m;
}
// C1.4: x = per-tree fade weight a in [0,1]; y = frame index (as f32).
@group(0) @binding(36) var<uniform> fadeCfg: vec4f;
// M1: shared leaf-scale rule (also in the raster VS), rank texture and config.
@group(0) @binding(37) var rankTex: texture_2d<u32>;
@group(0) @binding(38) var<uniform> leafCfgU: vec4u; // k, leafMesh, rankTexW, nRows
@group(0) @binding(39) var<uniform> leafCfgF: vec4f; // leaf centre xyz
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
fn leafRank(ix: u32) -> u32 {
  let tw = leafCfgU.z;
  return textureLoad(rankTex, vec2i(i32(ix % tw), i32(ix / tw)), 0).x;
}
// Identical hash in the raster vis shader and here: complementary selection with no gap.
var<private> heroMask: u32 = 0u;
// C0.5: raster hero hits report the GLOBAL instance id but must fetch the transform from the
// compacted LOCAL index (the raster build only stores the hero's parts).
var<private> heroLocalIx: u32 = 0xffffffffu;
// MS2F.2b: slot (0..15) whose mesh produced this raster hit (lab-tree variant at K=1).
var<private> heroSlot: u32 = 0u;
override TRACE_ONLY: bool = false;
override RASTER: bool = false; // H1: raster hero + sun shadow map active
override DBG_FMISS: u32 = 0u; // planner debug 22:10: 1 = magenta where forest vis hit but composite re-march missed, 2 = green = forest vis coverage
override PROBE: u32 = 0u; // 1 = leaf-mesh instances hit their box (no BLAS walk), timing probe // timing probe: primary trace only, rest compiled out
var<private> gPx: vec2u = vec2u(0u);
// Per-pixel LOD pick, once per plant (SI meshFade + lodRand per plant, not per part).
var<private> meshMask: u32 = 0u; var<private> impMask: u32 = 0u;
fn computeLodMasks() {
  meshMask = 0u; impMask = 0u; heroMask = 0u;
  for (var k = 0u; k < 4u; k = k + 1u) {
    let pr = plants[k];
    let iv = imps[pr.data.x & 0xFFu];
    let c = iv.centerRadius.xyz;
    let cw = vec3f(dot(pr.r0.xyz, c) + pr.r0.w, dot(pr.r1.xyz, c) + pr.r1.w, dot(pr.r2.xyz, c) + pr.r2.w);
    let mf = bandFade2(g.camPos.w, g.lodParams.x, distance(g.camPos.xyz, cw) / iv.trans.w);
    let pick = lodRand2(gPx, g.iparams.z, k, 1u);
    // MS2b: heroMask bit per tree with a>0 (rasterised mesh); its impostor serves secondary rays.
    if (tf(k) > 0.0) { impMask = impMask | (1u << k); heroMask = heroMask | (1u << k); continue; }
    if (pr.data.y == 0u) { impMask = impMask | (1u << k); continue; } // no mesh parts in TLAS
    if (pick <= mf) { meshMask = meshMask | (1u << k); }
    if (pick >= mf) { impMask = impMask | (1u << k); }
  }
}
var<private> cT: u32 = 0u; var<private> cI: u32 = 0u; var<private> cB: u32 = 0u; // per-ray counters (dbg 31)
var<private> gImpAlb: u32 = 0u;
var<private> gImpNormal: u32 = 0u;
var<private> gImpVis: u32 = 0u;
var<private> gImpSpread: f32 = 1.0;

const PI = 3.14159265;
const MAT_BARK = 0u; const MAT_LEAF = 1u; const MAT_TERRAIN = 2u;
const FLAG_GLOSSY = 1024u;
const FLT_MAX = 3.402823466e38;

fn invDir(v: f32) -> f32 {
  if (v == 0.0) { return FLT_MAX; }
  return 1.0 / v;
}
fn slab(b: Node, o: vec3f, inv: vec3f, tbest: f32) -> f32 {
  let a = (vec3f(b.bmin) - o) * inv; let c = (vec3f(b.bmax) - o) * inv;
  let n = min(a, c); let f = max(a, c);
  let t0 = max(0.0, max(n.x, max(n.y, n.z)));
  let t1 = min(tbest, min(f.x, min(f.y, f.z)));
  if (!(t1 >= t0) || any(a != a) || any(c != c)) { return -1.0; }
  return t0;
}
override FOREST_NEAR: f32 = 1.0e9; // ?fnear= (m); forest boxes within it are traced, beyond it rastered
/** distance from the camera to the closest point of a TLAS box (0 inside). */
fn boxDistCam(b: Box) -> f32 { return length(max(max(b.bmin - g.camPos.xyz, g.camPos.xyz - b.bmax), vec3f(0.0))); }
fn slabBox(b: Box, o: vec3f, inv: vec3f, tbest: f32) -> f32 {
  return slab(Node(b.bmin, b.a, b.bmax, b.b), o, inv, tbest);
}
struct TriHit { t: f32, u: f32, v: f32 };
fn triHit(o: vec3f, d: vec3f, v0: vec3f, v1: vec3f, v2: vec3f, tbest: f32) -> TriHit {
  let e1 = v1 - v0; let e2 = v2 - v0;
  let pv = cross(d, e2); let det = dot(e1, pv);
  if (abs(det) < 1e-12) { return TriHit(-1.0, 0.0, 0.0); }
  let id = 1.0 / det; let tv = o - v0;
  let u = dot(tv, pv) * id; if (u < 0.0 || u > 1.0) { return TriHit(-1.0, 0.0, 0.0); }
  let qv = cross(tv, e1); let v = dot(d, qv) * id;
  if (v < 0.0 || u + v > 1.0) { return TriHit(-1.0, 0.0, 0.0); }
  let t = dot(e2, qv) * id;
  if (t > 1e-6 && t < tbest) { return TriHit(t, u, v); }
  return TriHit(-1.0, 0.0, 0.0);
}

struct Hit { t: f32, inst: u32, prim: u32, kind: u32, u: f32, v: f32 };
const MISS = Hit(1.0e30, 0xffffffffu, 0xffffffffu, 0xffffffffu, 0.0, 0.0);

fn slab2(mn: vec3f, mx: vec3f, o: vec3f, inv: vec3f, tbest: f32) -> f32 {
  return slab(Node(mn, 0u, mx, 0u), o, inv, tbest);
}
/** CWBVH node test (tinybvh traverse_cwbvh.cl, scalar path, plain q8 unpack). Returns
 *  (ngroup.x, ngroup.y, tgroup.x, tgroup.y) for node n0..n4 against the ray. */
fn q8(w: u32, k: u32) -> f32 { return f32((w >> (8u * k)) & 255u); }
fn cwTest(n0: vec4f, n1: vec4f, n2: vec4f, n3: vec4f, n4: vec4f, o: vec3f, rD: vec3f, octinv4: u32, tmax: f32) -> vec4u {
  let e4 = bitcast<u32>(n0.w);
  let idir = vec3f(bitcast<f32>((e4 & 255u) << 23u), bitcast<f32>(((e4 >> 8u) & 255u) << 23u), bitcast<f32>(((e4 >> 16u) & 255u) << 23u)) * rD;
  let org = (n0.xyz - o) * rD;
  var hitmask = 0u;
  for (var h = 0u; h < 2u; h = h + 1u) {
    let meta4 = bitcast<u32>(select(n1.z, n1.w, h == 1u));
    let isInner4 = (meta4 & (meta4 << 1u)) & 0x10101010u;
    let innerMask4 = (isInner4 << 4u) - (isInner4 >> 4u);
    let bitIndex4 = (meta4 ^ (octinv4 & innerMask4)) & 0x1F1F1F1Fu;
    let childBits4 = (meta4 >> 5u) & 0x07070707u;
    let wlx = bitcast<u32>(select(n2.x, n2.y, h == 1u)); let whx = bitcast<u32>(select(n3.z, n3.w, h == 1u));
    let wly = bitcast<u32>(select(n2.z, n2.w, h == 1u)); let why = bitcast<u32>(select(n4.x, n4.y, h == 1u));
    let wlz = bitcast<u32>(select(n3.x, n3.y, h == 1u)); let whz = bitcast<u32>(select(n4.z, n4.w, h == 1u));
    let lx = select(wlx, whx, rD.x < 0.0); let hx = select(whx, wlx, rD.x < 0.0);
    let ly = select(wly, why, rD.y < 0.0); let hy = select(why, wly, rD.y < 0.0);
    let lz = select(wlz, whz, rD.z < 0.0); let hz = select(whz, wlz, rD.z < 0.0);
    for (var k = 0u; k < 4u; k = k + 1u) {
      let tmin = max(max(max(fma(q8(lx, k), idir.x, org.x), fma(q8(ly, k), idir.y, org.y)), fma(q8(lz, k), idir.z, org.z)), 0.0);
      let tmx = min(min(min(fma(q8(hx, k), idir.x, org.x), fma(q8(hy, k), idir.y, org.y)), fma(q8(hz, k), idir.z, org.z)), tmax);
      if (tmin <= tmx) { hitmask = hitmask | (((childBits4 >> (8u * k)) & 255u) << ((bitIndex4 >> (8u * k)) & 31u)); }
    }
  }
  return vec4u(bitcast<u32>(n1.x), (hitmask & 0xFF000000u) | (e4 >> 24u), bitcast<u32>(n1.y), hitmask & 0x00FFFFFFu);
}
fn octInv4(d: vec3f) -> u32 {
  return (7u - (select(0u, 4u, d.x < 0.0) | select(0u, 2u, d.y < 0.0) | select(0u, 1u, d.z < 0.0))) * 0x01010101u;
}
/** BLAS walk (CWBVH). Hit.prim = ordered triangle index (otris[prim*3]). */
fn walkBlasG(o: vec3f, d: vec3f, rD: vec3f, tbest: f32, root: u32, anyHit: bool) -> Hit {
  var tmax = tbest; var res = MISS;
  var stack: array<u32, 24>; var sp = 0u;
  let oi4 = octInv4(d);
  var ng = vec2u(root, 0x80000000u); var tg = vec2u(0u, 0u); var parent = 0u;
  loop {
    if (ng.y > 0x00FFFFFFu) {
      let imask = ng.y;
      let cbi = firstLeadingBit(ng.y);
      ng.y = ng.y & ~(1u << cbi);
      if (ng.y > 0x00FFFFFFu && sp < 24u) { stack[sp] = (parent << 8u) | (ng.y >> 24u); sp = sp + 1u; }
      let slot = (cbi - 24u) ^ (oi4 & 255u);
      let rel = countOneBits(imask & ~(0xFFFFFFFFu << slot));
      let ni = ng.x + rel; let b = ni * 5u;
      cB = cB + 1u;
      let r = cwTest(cwB[b], cwB[b + 1u], cwB[b + 2u], cwB[b + 3u], cwB[b + 4u], o, rD, oi4, tmax);
      parent = ni; ng = r.xy; tg = r.zw;
    }
    loop {
      if (tg.y == 0u) { break; }
      let ti = firstLeadingBit(tg.y);
      let k = tg.x + ti * 3u;
      tg.y = tg.y - (1u << ti);
      let h = triHit(o, d, otris[k].xyz, otris[k + 1u].xyz, otris[k + 2u].xyz, tmax);
      if (h.t >= 0.0) { tmax = h.t; res = Hit(h.t, 0u, k / 3u, 0u, h.u, h.v); if (anyHit) { return res; } }
    }
    if (ng.y <= 0x00FFFFFFu) {
      if (sp == 0u) { break; }
      sp = sp - 1u; let e = stack[sp];
      parent = e >> 8u; let pa = parent * 5u;
      ng = vec2u(bitcast<u32>(cwB[pa + 1u].x), ((e & 255u) << 24u) | (bitcast<u32>(cwB[pa].w) >> 24u));
    }
  }
  return res;
}
/** TLAS walk (CWBVH); prims are instance slots k -> boxes[sz.w + k]. shadow: first blocker wins. */
fn traceTlas(o: vec3f, d: vec3f, tIn: f32, shadow: bool, allowHeroImp: bool) -> Hit {
  let inv = vec3f(invDir(d.x), invDir(d.y), invDir(d.z));
  var res = MISS; res.t = tIn;
  var stack: array<u32, 24>; var sp = 0u;
  let oi4 = octInv4(d);
  var ng = vec2u(0u, 0x80000000u); var tg = vec2u(0u, 0u); var parent = 0u;
  loop {
    if (ng.y > 0x00FFFFFFu) {
      let imask = ng.y;
      let cbi = firstLeadingBit(ng.y);
      ng.y = ng.y & ~(1u << cbi);
      if (ng.y > 0x00FFFFFFu && sp < 24u) { stack[sp] = (parent << 8u) | (ng.y >> 24u); sp = sp + 1u; }
      let slot = (cbi - 24u) ^ (oi4 & 255u);
      let rel = countOneBits(imask & ~(0xFFFFFFFFu << slot));
      let ni = ng.x + rel; let b = ni * 5u;
      cT = cT + 1u;
      let r = cwTest(cwT[b], cwT[b + 1u], cwT[b + 2u], cwT[b + 3u], cwT[b + 4u], o, inv, oi4, res.t);
      parent = ni; ng = r.xy; tg = r.zw;
    }
    loop {
      if (tg.y == 0u) { break; }
      let ti = firstLeadingBit(tg.y);
      let slotK = tg.x + ti;
      tg.y = tg.y - (1u << ti);
      cI = cI + 1u;
      let bx = boxes[sz.w + slotK]; let instIx = bx.a; let inst = instances[instIx];
      if (inst.mi.w == 1u || inst.mi.w == 3u) { continue; }
      // F1: kind 5 = forest impostor, always eligible (no hero LOD mask).
      if ((inst.mi.w == 0u && ((meshMask >> inst.mi.z) & 1u) == 0u) ||
          (inst.mi.w == 4u && ((impMask >> inst.mi.z) & 1u) == 0u)) { continue; }
      if (PROBE == 1u && inst.mi.w == 0u && inst.mi.y == sz.z) { let nb = slabBox(bx, o, inv, res.t); if (nb >= 0.0) { res = Hit(nb, instIx, 0u, 0u, 0.0, 0.0); if (shadow) { return res; } } continue; }
      if (inst.mi.w == 0u) {
        let oo = (inst.wto * vec4f(o, 1.0)).xyz; let od = (inst.wto * vec4f(d, 0.0)).xyz;
        let oi = vec3f(invDir(od.x), invDir(od.y), invDir(od.z));
        var h = walkBlasG(oo, od, oi, res.t, meshInfo[inst.mi.y * 8u + 5u], shadow);
        if (h.t < res.t) { h.inst = instIx; h.kind = 0u; res = h; if (shadow) { return res; } }
      } else if (inst.mi.w == 4u || inst.mi.w == 5u) { // 5 = F1 forest impostor
        if (PROBE == 2u) { continue; }
        // User 21:40 split: forest trees farther than FOREST_NEAR from the CAMERA come from the raster
        // vis pass (cheap); nearer ones are ray-traced here exactly like F1 (primary + shadow rays).
        if (inst.mi.w == 5u && boxDistCam(bx) > FOREST_NEAR) { continue; }
        // H1: the hero's impostor proxy must not cast the solid fake shadow; the raster
        // sun-shadow map supplies its real mesh shadow. Skip the proxy in primary AND shadow.
        // C1.4: the slot tree's impostor is used only where its raster mesh was discarded.
        // N1b: the wood-LOD dither can discard a raster pixel even at fadeA=1, so a no-vis
        // primary ray must be allowed to hit the hero impostor there. Shadow/occlusion traces
        // still suppress it (allowHeroImp=false) so it cannot occlude the real mesh.
        // F1: only hero proxies (kind 4) are dither-suppressed by their own mesh; forest (5) never.
        if (inst.mi.w == 4u && (((heroMask >> inst.mi.z) & 1u) != 0u) && !allowHeroImp &&
            fadeHash(gPx, g.iparams.z) < tf(min(inst.mi.z, 3u))) { continue; }
        let imp = marchPlant(instIx, o, d, shadow);
        if (imp.hit && (shadow || imp.t < res.t)) { res = Hit(select(imp.t, min(imp.t, res.t * 0.999), shadow), instIx, 0u, 4u, imp.uv.x, imp.uv.y); if (shadow) { return res; } }
      } else {
        let near = slabBox(bx, o, inv, res.t);
        if (near >= 0.0) { res = Hit(near, instIx, instIx, inst.mi.w, 0.0, 0.0); if (shadow) { return res; } }
      }
    }
    if (ng.y <= 0x00FFFFFFu) {
      if (sp == 0u) { break; }
      sp = sp - 1u; let e = stack[sp];
      parent = e >> 8u; let pa = parent * 5u;
      ng = vec2u(bitcast<u32>(cwT[pa + 1u].x), ((e & 255u) << 24u) | (bitcast<u32>(cwT[pa].w) >> 24u));
    }
  }
  return res;
}

fn tracePrimary(o: vec3f, d: vec3f, allowHeroImp: bool) -> Hit {
  return traceTlas(o, d, 1.0e5, false, allowHeroImp); // SI farRay()
}

/** any-hit shadow ray (terminate on first accept). */
fn traceShadow(o: vec3f, d: vec3f, tmax: f32) -> bool {
  return traceTlas(o, d, tmax, true, false).t < tmax;
}

/** MS1: 3x3 PCF sun-shadow lookup in tree `treeIx`'s layer. Returns 1 = lit, 0 = shadowed. */
fn sunShadowFactor(p: vec3f, treeIx: u32) -> f32 {
  if (heroId.w > 0.5) { return 1.0; } // C1.3 debug: no slot -> no hero shadow
  let ti = min(treeIx, 3u);
  let c = sunVPs[ti] * vec4f(p, 1.0);
  if (c.w <= 0.0) { return 1.0; }
  let ndc = c.xyz / c.w;
  // C0.6: sunViewProj is an ortho projection -> ndc.xy in [-1,1], not [0,1]. Remap before
  // the bounds test and the texture lookup; otherwise half the map early-outs to lit (1.0).
  let q = ndc.xy * 0.5 + 0.5;
  if (any(q < vec2f(0.0)) || any(q > vec2f(1.0)) || ndc.z < 0.0 || ndc.z > 1.0) { return 1.0; }
  let dim = vec2f(textureDimensions(sunShadowMap));
  let uv = vec2f(q.x, 1.0 - q.y); // WebGPU framebuffer Y is down
  let texel = 1.0 / dim;
  var lit = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y)) * texel;
      lit += textureSampleCompareLevel(sunShadowMap, sunShadowSamp, clamp(uv + o, vec2f(0.0), vec2f(1.0)), i32(ti), ndc.z - 0.0015);
    }
  }
  return lit / 9.0;
}

// __CAMERA_FUNCTIONS__

// pcg/hash2/rnd/camSeed/camTaaJitter now come from the shared camera.wgsl chunk.
fn cosineSample(n: vec3f, s: ptr<function, u32>) -> vec3f {
  let u1 = rnd(s); let u2 = rnd(s);
  let rr = sqrt(u1); let phi = 6.2831853 * u2;
  let t = normalize(select(cross(n, vec3f(1.0, 0.0, 0.0)), cross(n, vec3f(0.0, 1.0, 0.0)), abs(n.y) < 0.99));
  let b = cross(n, t);
  return normalize(t * (rr * cos(phi)) + b * (rr * sin(phi)) + n * sqrt(max(0.0, 1.0 - u1)));
}
fn treeTint(seed: u32, leafiness: f32) -> vec3f {
  if (seed == 0u) { return vec3f(1.0); }
  let st = pcg(seed * 7919u);
  let h1 = f32(st & 0xFFFFu) / 65535.0; let h2 = f32(st >> 16u) / 65535.0;
  let leafT = mix(vec3f(0.82, 1.0, 0.70), vec3f(1.18, 1.02, 0.62), h1) * mix(0.78, 1.18, h2);
  return mix(vec3f(1.0), leafT, leafiness);
}
fn hashf2(p: vec2f) -> f32 { let q = vec2u(vec2i(floor(p)) + vec2i(65536)); return f32(hash2(q)) * (1.0 / 4294967295.0); }
fn vnoise2(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  let a = hashf2(i); let b = hashf2(i + vec2f(1.0, 0.0)); let c = hashf2(i + vec2f(0.0, 1.0)); let d = hashf2(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn terrainAlbedo(p: vec3f, n: vec3f) -> vec3f {
  let n1 = vnoise2(p.xz * 0.015); let n2 = vnoise2(p.xz * 0.12); let n3 = vnoise2(p.xz * 0.9);
  let grass = mix(vec3f(0.050, 0.080, 0.022), vec3f(0.105, 0.115, 0.040), n1);
  let dirt = vec3f(0.085, 0.066, 0.046);
  let m = smoothstep(0.55, 0.85, n2 * 0.7 + n3 * 0.3);
  var cc = mix(grass, dirt, m * 0.65);
  cc = mix(cc, vec3f(0.12, 0.11, 0.10), smoothstep(0.22, 0.45, 1.0 - n.y));
  return cc * (0.85 + 0.3 * n3);
}
fn cloudFbm(p0: vec2f) -> f32 {
  var s = 0.0; var a = 0.5; var p = p0;
  for (var i = 0; i < 5; i = i + 1) { s += a * vnoise2(p); p = p * 2.07 + vec2f(13.1, 7.7); a *= 0.5; }
  return s;
}
fn skyColor(d: vec3f) -> vec3f {
  let L = g.sunDir.xyz;
  let y = clamp(d.y, -1.0, 1.0);
  var c = mix(vec3f(0.40, 0.56, 0.80), vec3f(0.045, 0.14, 0.46), pow(max(y, 0.0), 0.5));
  if (y < 0.0) { c = vec3f(0.40, 0.56, 0.80) * mix(1.0, 0.85, clamp(-y * 4.0, 0.0, 1.0)); }
  let s = max(dot(d, L), 0.0);
  c += vec3f(1.0, 0.85, 0.62) * (0.15 * pow(s, 6.0) + 0.45 * pow(s, 64.0));
  if (y > 0.0) {
    let uv = d.xz / (y + 0.06) * 0.55;
    let n = cloudFbm(uv * 1.3);
    let cover = smoothstep(0.52, 0.72, n) * smoothstep(0.0, 0.12, y);
    let shade = clamp((cloudFbm(uv * 1.3 + L.xz * 0.06) - n) * 4.0 + 0.6, 0.0, 1.0);
    let cloud = mix(vec3f(0.55, 0.60, 0.68), vec3f(1.25, 1.22, 1.15), shade);
    c = mix(c, cloud, cover * 0.95);
  }
  return c;
}
fn hazeColor(d: vec3f) -> vec3f {
  let s = max(dot(d, g.sunDir.xyz), 0.0);
  return vec3f(0.47, 0.58, 0.72) * 0.95 + vec3f(1.0, 0.85, 0.62) * (0.10 * pow(s, 4.0) + 0.25 * pow(s, 24.0));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let px = gid.xy;
  gPx = px; computeLodMasks();
  let W = sz.x; let H = sz.y;
  if (px.x >= W || px.y >= H) { return; }
  let i = px.y * W + px.x;
  let dbg = g.iparams.y;
  var rng = camSeed(px, g.iparams.z); // secondary rays reuse this stream
  // R2: the jitter + primary ray formula now lives once in camera.wgsl.
  let d = primaryRay(px, W, H, g.iparams.z, g.iparams.x, &rng);
  let org = g.camPos.xyz;
  var h = MISS;
  let vis = textureLoad(heroVis, min(px, textureDimensions(heroVis) - 1u), 0).xy;
  if (heroMask != 0u && vis.x != 0u) {
    // raster hero hit: exact t/u/v from this pixel's own ray against the rasterised triangle
    // C0.5: vis carries the hero-LOCAL instance index; SW uses the global index (offset by
    // the parts of earlier trees). Report the global id, keep the local instance's transform.
    let slot = vis.x >> 28u; let copy = slot >> 2u;
    let ixLocal = (vis.x & 0x0fffffffu) - 1u;
    let ix = ixLocal + u32(heroId.x);
    heroLocalIx = ixLocal; heroSlot = slot;
    let inst = slottedInst(instances[ixLocal], copy); let k = vis.y * 3u;
    // M1: the raster VS drew this leaf scaled about its centre; transform the ray into the
    // SAME scaled object space so the re-intersect hits the surviving triangle.
    let cl = leafCfgF.xyz;
    let cw = (inst.otw * vec4f(cl, 1.0)).xyz;
    let dl = select(distance(g.camPos.xyz, cw) + leafCfgF.w, leafCfgF.w, leafCfgU.w != 0u);
    let scl = leafScale(leafRank(ixLocal), dl);
    let invS = select(1.0, 1.0 / max(1e-6, scl), scl > 0.0);
    let W = mat3x3f(inst.wto[0].xyz, inst.wto[1].xyz, inst.wto[2].xyz);
    let wt = inst.wto[3].xyz;
    let oo = cl + (W * g.camPos.xyz + wt - cl) * invS;
    let od = (W * d) * invS;
    let v0 = otris[k].xyz; let e1 = otris[k + 1u].xyz - v0; let e2 = otris[k + 2u].xyz - v0;
    let pv = cross(od, e2); let den = dot(e1, pv); let idt = select(1.0 / den, 0.0, abs(den) < 1e-12);
    let tv = oo - v0; let qv = cross(tv, e1);
    let ht = dot(e2, qv) * idt;
    let bu = dot(tv, pv) * idt; let bv = dot(od, qv) * idt;
    h = Hit(ht, ix, vis.y, 0u, clamp(bu, 0.0, 1.0), clamp(bv, 0.0, 1.0));
    let h2 = traceTlas(g.camPos.xyz, d, ht, false, false);
    if (h2.t < ht) { h = h2; heroLocalIx = 0xffffffffu; heroSlot = 0u; }
  } else {
    h = tracePrimary(g.camPos.xyz, d, true); // no raster vis: allow hero impostor to fill LOD-dither gaps
  }
  // F2a: composite the rasterised forest matte. One tree re-march here recovers its exact
  // atlas uv + packed samples; no traversal of the 282k-forest TLAS (which no longer exists).
  if (DBG_FMISS == 3u) { let f3 = textureLoad(forestIdTex, vec2i(px), 0).r; if (f3 == 0xFFFFFFFFu) { outImg[i] = vec4f(1.0, 0.0, 1.0, 1.0); return; } }
  if (DBG_FMISS == 2u) { let f2 = textureLoad(forestIdTex, vec2i(px), 0).r; if (f2 != 0u) { outImg[i] = vec4f(0.0, 1.0, 0.0, 1.0); return; } }
  if (FOREST_ON) {
    let fid = textureLoad(forestIdTex, vec2i(px), 0).r;
    let ft = textureLoad(forestTTex, vec2i(px), 0).r;
    if (fid != 0u && fid != 0xFFFFFFFEu && ft < h.t) {
      let fh = marchPlant(fid - 1u, org, d, false);
      if (DBG_FMISS == 1u && !fh.hit) { outImg[i] = vec4f(1.0, 0.0, 1.0, 1.0); return; }
      if (fh.hit) {
        h = Hit(fh.t, fid - 1u, 0u, 5u, fh.uv.x, fh.uv.y);
        heroLocalIx = 0xffffffffu; heroSlot = 0u;
      }
    }
  }
  // MS2F.2b: hole gate. Magenta = impostor dropped by slotMeshCovers with no mesh/other hit
  // behind it (must be 0). Slot-coloured = a raster mesh pixel, coloured by slot 0..15.
  if (dbg == 33u) {
    let fidD = textureLoad(forestIdTex, vec2i(px), 0).r;
    let dropped = fidD == 0xFFFFFFFEu;
    if (dropped && vis.x == 0u && (h.inst == 0xffffffffu || h.kind == 2u)) {
      outImg[i] = vec4f(1.0, 0.0, 1.0, 1.0); return;
    }
    if (vis.x != 0u) {
      let sv = (f32(vis.x >> 28u) + 0.5) / 16.0;
      outImg[i] = vec4f(sv, 0.2, 1.0 - sv, 1.0); return;
    }
    if (dropped) { outImg[i] = vec4f(0.0, 0.0, 1.0, 1.0); return; }
  }
  if (TRACE_ONLY) { outImg[i] = vec4f(vec3f(h.t * 0.01), 1.0); return; }
  if (dbg == 31u) { let o31 = outImg[i]; outImg[i] = vec4f(o31.rgb + vec3f(f32(cT), f32(cI), f32(cB)), o31.a + 1.0); return; }
  var col = vec3f(0.0);
  if (h.inst == 0xffffffffu) {
    col = skyColor(d);
    if (dot(d, g.sunDir.xyz) > 0.99995) { col += vec3f(60.0, 52.0, 40.0); }
    if (dbg != 0u) { col = vec3f(0.35, 0.45, 0.6); }
  } else {
    let p = org + d * h.t;
    let inst = slottedInst(instances[select(h.inst, heroLocalIx, heroLocalIx != 0xffffffffu)], heroSlot >> 2u);
    if (h.kind == 4u || h.kind == 5u) { // hero proxies and forest trees: impostorShade.wgsl
      col = shadeImpostor(p, d, h.t, inst, select(h.inst, heroLocalIx, heroLocalIx != 0xffffffffu), dbg);
    } else {
    let mesh = inst.mi.y;
    let ot = h.prim * 3u;
    let tri = bitcast<u32>(otris[ot].w);
    let i0 = indices[tri * 3u] * 3u; let i1 = indices[tri * 3u + 1u] * 3u; let i2 = indices[tri * 3u + 2u] * 3u;
    let v0 = otris[ot].xyz; let v1 = otris[ot + 1u].xyz; let v2 = otris[ot + 2u].xyz;
    let e1 = (inst.otw * vec4f(v1 - v0, 0.0)).xyz;
    let e2 = (inst.otw * vec4f(v2 - v0, 0.0)).xyz;
    var ng = normalize(cross(e1, e2));
    // SI tri.rchit computes `underside` from the UNFLIPPed geometric normal, BEFORE main.rgen
    // flips ng toward the viewer. Capturing it here keeps the paler leaf underside.
    let leafUnderside = dot(ng, d) > 0.0;
    let bary = vec3f(1.0 - h.u - h.v, h.u, h.v);
    // nrms is vec4 PER VERTEX; i0/i1/i2 are float offsets into verts (vertex*3).
    let vi0 = i0 / 3u; let vi1 = i1 / 3u; let vi2 = i2 / 3u;
    let na = nrms[vi0].xyz; let nb = nrms[vi1].xyz; let nc = nrms[vi2].xyz;
    let leafId = u32(nrms[vi0].w); // SI tri.rchit: mbyte >> 2, packed from the real mtree material byte
    var n = normalize((inst.otw * vec4f(na * bary.x + nb * bary.y + nc * bary.z, 0.0)).xyz);
    if (dot(ng, d) > 0.0) { ng = -ng; }
    if (dot(n, ng) < 0.0) { n = -n; }
    let nv = dot(n, -d);
    if (nv < 0.03) { n = normalize(n - d * (0.03 - nv)); }
    var isLeaf = mesh == sz.z; // leaf mesh is the last one (SI JSON alpha:false, untextured)
    if (h.kind == 2u) { ng = vec3f(0.0, 1.0, 0.0); n = ng; isLeaf = false; }
    var albedo = select(vec3f(0.105, 0.082, 0.064), terrainAlbedo(p, n), h.kind == 2u);
    var trans = vec3f(0.0);
    var flags = 0u;
    if (isLeaf) {
      let underside = leafUnderside;
      let base = select(vec3f(0.048, 0.088, 0.020), vec3f(0.100, 0.135, 0.052), underside);
      // SI tri.rchit: pcg(leafId*7919 + gl_InstanceID*104729 + 17); our mtree leaf tris all
      // carry leafId=0, so only the instance index varies (seeds[] is 0 in the gallery).
      let lr = pcg(leafId * 7919u + (h.inst + info.x) * 104729u + 17u);
      let h1 = f32(lr & 0xFFFFu) / 65535.0; let h2 = f32(lr >> 16u) / 65535.0;
      let hue = mix(vec3f(1.15, 1.0, 0.65), vec3f(0.86, 1.0, 1.18), h1);
      albedo = base * hue * mix(0.70, 1.28, h2 * h2) * treeTint(slotSeed(inst, seeds[h.inst], heroSlot >> 2u), 1.0);
      flags = select(FLAG_GLOSSY, 0u, underside);
      trans = 0.33 * vec3f(0.21, 0.27, 0.12) * albedo;
    }
    let L = g.sunDir.xyz;
    let ndl = dot(n, L);
    var sh = 0.0;
    if (ndl > 0.0 || isLeaf) {
      sh = 1.0;
      // H1: hero mesh pixels and the ground under it take their sun shadow from the raster
      // shadow map (leaf-shaped, no solid proxy). Other surfaces keep SI's traced shadow.
      let isHeroPixel = h.kind == 0u && ((heroMask >> inst.mi.z) & 1u) != 0u;
      let isGround = h.kind == 2u;
      // SI main.rgen:163-164: offset the shadow origin to the side the light is on, so
      // back-lit leaves don't hit themselves.
      let shSide = select(-1.0, 1.0, dot(ng, L) >= 0.0);
      let traced = select(1.0, 0.0, traceShadow(p + ng * shSide * (0.003 + h.t * 1.5e-4), L, 1.0e4));
      // MS2b: per-tree a. Ground is not dithered: it uses the max of the active trees' a
      // (i.e. any meshed tree makes it take its leaf-shaped shadow) and the primary tree's layer.
      let useMesh = fadeHash(gPx, g.iparams.z) < select(tf(heroSlot), treeFadeMax(), isGround);
      // C1.5b: when no mesh slot is active (a = 0) skip the 9-tap shadow-map lookup entirely.
      if (RASTER && useMesh && (isHeroPixel || isGround)) {
        var mapped = 1.0;
        if (isGround) {
          // MS2c: all layers share the union VP, each holds only its own tree -> the ground
          // shadow is the MIN over active layers (a single tree's layer alone loses the others).
          for (var ti = 0u; ti < 4u; ti = ti + 1u) {
            if (tf(ti) > 0.0) { mapped = min(mapped, sunShadowFactor(p + n * 0.02, ti)); }
          }
        } else {
          mapped = sunShadowFactor(p + n * 0.02, min(inst.mi.z, 3u)); // mesh pixel: own layer
        }
        sh = forestSunShade(p + n * 0.02, isGround, isHeroPixel, select(mapped, min(mapped, traced), isGround));
      } else {
        sh = forestSunShade(p + n * 0.02, isGround, isHeroPixel, traced);
      }
    }
    var ao = 1.0;
    // SI main.rgen:220-232: ground uses a 30 m AO range (the canopy blocks the sky well beyond
    // the immediate 4 m), and both are skipped past 600 m / 150 m.
    let aoRange = select(g.params.w, 30.0, h.kind == 2u);
    if (g.iparams.w > 0u && h.t < select(150.0, 600.0, h.kind == 2u)) {
      var occ = 0.0;
      for (var k = 0u; k < g.iparams.w; k = k + 1u) {
        let d2 = cosineSample(n, &rng);
        if (traceShadow(p + ng * 0.01, d2, aoRange)) { occ += 1.0; }
      }
      ao *= 1.0 - occ / f32(g.iparams.w);
    }
    // SI main.rgen:23 sunColor() = vec3(1.0, 0.92, 0.80) * sunDir.w. Using sunDir.xyz here
    // zeroes R when the sun azimuth is 180 deg (sunDir.x == 0), which darkens the ground.
    let hostLit = g.hostKey.w > 0.5;
    let E = select(vec3f(1.0, 0.92, 0.80) * g.sunDir.w, g.hostKey.rgb * PI, hostLit); // FS3b: terrain units
    var direct = albedo / PI * E * max(ndl, 0.0) * sh;
    if (isLeaf) {
      direct += trans * 2.0 / PI * E * max(-ndl, 0.0) * sh;
      if ((flags & FLAG_GLOSSY) != 0u && ndl > 0.0) {
        let V = -d; let Hv = normalize(L + V);
        let NdH = max(dot(n, Hv), 0.0); let NdV = max(dot(n, V), 1e-3);
        let a = 0.35 * 0.35; let a2 = a * a;
        let dd = NdH * NdH * (a2 - 1.0) + 1.0;
        let D = a2 / (PI * dd * dd);
        let F = 0.04 + 0.96 * pow(1.0 - max(dot(Hv, V), 0.0), 5.0);
        let kk = a * 0.5;
        let G = ndl / (ndl * (1.0 - kk) + kk) * NdV / (NdV * (1.0 - kk) + kk);
        direct += E * (D * F * G / (4.0 * NdV)) * sh;
      }
    }
    let amb = select(mix(vec3f(0.05, 0.06, 0.035), vec3f(0.13, 0.20, 0.36), n.y * 0.5 + 0.5),
                     mix(g.hostGround.rgb, g.hostSky.rgb, n.y * 0.5 + 0.5), hostLit);
    col = direct + albedo * amb * ao;
    if (dbg == 2u) { col = n * 0.5 + 0.5; }
    else if (dbg == 3u) { col = sqrt(albedo) * 1.4; }
    else if (dbg == 4u) { col = vec3f(ao); }
    else if (dbg == 5u) { col = vec3f(sh); }
    else if (dbg == 8u) { col = trans * 2.0 / PI * E * max(-ndl, 0.0) * sh; }
    else if (dbg == 10u) { col = albedo / PI * E * max(ndl, 0.0) * sh + albedo * amb * ao; }
    if (g.extra.x > 0.0 && dbg == 0u) {
      let beta = (vec3f(5.8e-6, 13.5e-6, 33.1e-6) + vec3f(2e-6)) * g.extra.x;
      let T = exp(-beta * h.t);
      col = col * T + hazeColor(d) * (vec3f(1.0) - T);
    }
    }
  }
  // N1b UE5-Nanite-style visualise: wood cluster colour = LOD level (green/yellow/red), or a
  // stable random hue per group. The meta is stashed in otris[v1].w of appended LOD triangles;
  // original-pool geometry (leaves, other wood, impostors) has prim < fadeCfg.w and is untouched.
  if (fadeCfg.z > 0.5 && h.kind == 0u && h.inst != 0xffffffffu && h.prim >= u32(fadeCfg.w)) {
    let mv = bitcast<u32>(otris[h.prim * 3u + 1u].w);
    {
      let lev = mv & 3u; let gid = mv >> 2u;
      var nc = vec3f(0.0, 1.0, 0.0); // L0 green
      if (lev == 1u) { nc = vec3f(1.0, 1.0, 0.0); } // L1 yellow
      else if (lev == 2u) { nc = vec3f(1.0, 0.0, 0.0); } // L2 red
      if (fadeCfg.z > 1.5) {
        let h0 = fract(f32(gid & 4095u) * 0.61803398875);
        nc = clamp(abs(fract(h0 + vec3f(0.0, 0.6666667, 0.3333333)) * 6.0 - 3.0) - 1.0, vec3f(0.0), vec3f(1.0));
      }
      col = nc;
    }
  }
  if (p5Mode.x == 1u) {
    // P5: current frame only, hit distance in alpha (taa.comp reads a separate depth image in SI).
    let ht = select(h.t, 60000.0, h.inst == 0xffffffffu);
    textureStore(curTex, vec2i(px), vec4f(col, min(ht, 60000.0)));
  } else {
    // legacy accumulate (one invocation per pixel; frame loop is a separate dispatch from the host)
    let old = outImg[i];
    outImg[i] = vec4f(old.rgb + col, old.a + 1.0);
  }
}
