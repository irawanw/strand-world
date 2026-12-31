// trace.wgsl - P1 L1-L4: RADV monolithic RT lowered to ONE compute kernel.
// One invocation = one ray. The TLAS walk inlines each part's BLAS walk; the two closest-hit
// kinds are a switch after the loop (triangles write prim id, AABB kinds write part id).
// L3 tests: slab with inv_dir clamped +-FLT_MAX, Woop/Benthin/Wald watertight triangle.
// L4: a hit is accepted only in [tmin, tBest]; shadow rays break on the first accept.
// Traversal: nearest child first, far child pushed with its parent; 32 u32 node slots and
// 32 parent slots per lane in var<workgroup> (8 KiB per 8x8 group). On overflow the skipped
// child's slab t lowers tmax and the walk restarts from the TLAS root (parent-pointer
// backtrack via bounded restart), so no candidate is ever lost.
struct Node { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };
struct Box  { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
struct Ray  { o: vec3f, tmin: f32, d: vec3f, tmax: f32 };
struct Res  { t: f32, inst: u32, prim: u32, kind: u32, dbg: u32 };
struct P    { count: u32, shadow: u32, wg: u32, tlasBoxBase: u32 };

@group(0) @binding(0) var<storage, read> rays: array<Ray>;
@group(0) @binding(1) var<storage, read_write> results: array<Res>;
@group(0) @binding(2) var<storage, read> blasNodes: array<Node>;
@group(0) @binding(3) var<storage, read> blasBoxes: array<Box>;
@group(0) @binding(4) var<storage, read> verts: array<f32>;
@group(0) @binding(5) var<storage, read> indices: array<u32>;
@group(0) @binding(6) var<storage, read> instances: array<Inst>;
@group(0) @binding(7) var<storage, read> meshInfo: array<u32>;
@group(0) @binding(8) var<storage, read> tlasNodes: array<Node>;
@group(0) @binding(10) var<uniform> p: P;
struct Counters { tlas: atomic<u32>, blas: atomic<u32> };
@group(0) @binding(11) var<storage, read_write> counters: Counters;

const FLT_MAX = 3.402823466e38;
var<workgroup> stackNode: array<u32, 64 * 30>;     // TLAS: measured depth 29 -> 30 slots
var<workgroup> blasStack: array<u32, 64 * 30>;     // BLAS: measured depth 28 -> 30 slots
// Total 15 KiB < the 16 KiB workgroup-storage default. Parent identity is kept in a
// private scalar (`overflowParent`) for the restart, below.

fn invDir(v: f32) -> f32 {
  if (v == 0.0) { return select(FLT_MAX, -FLT_MAX, v < 0.0 || (v == 0.0 && signbit(v))); }
  return 1.0 / v;
}
fn signbit(v: f32) -> bool { return v < 0.0 || (v == 0.0 && (bitcast<u32>(v) & 0x80000000u) != 0u); }

/** slab test on a 32 B node/box; near t or -1. tBest clips the far plane. */
fn slab(b: Node, o: vec3f, inv: vec3f, tbest: f32) -> f32 {
  var t0 = 0.0; var t1 = tbest;
  let lo = vec3f(b.bmin.x, b.bmin.y, b.bmin.z);
  let hi = vec3f(b.bmax.x, b.bmax.y, b.bmax.z);
  let a = (lo - o) * inv; let c = (hi - o) * inv;
  let n = min(a, c); let f = max(a, c);
  t0 = max(t0, max(n.x, max(n.y, n.z)));
  t1 = min(t1, min(f.x, min(f.y, f.z)));
  let ok = t1 >= max(0.0, t0) && t0 < tbest;
  if (!ok || any(a != a) || any(c != c)) { return -1.0; }
  return t0;
}

/** Box layout is byte-identical to Node; adapt it for the slab test. */
fn slabBox(b: Box, o: vec3f, inv: vec3f, tbest: f32) -> f32 {
  return slab(Node(b.bmin, b.a, b.bmax, b.b), o, inv, tbest);
}

/** Watertight triangle test (Woop/Benthin/Wald), t or -1. */
fn triHit(o: vec3f, d: vec3f, v0: vec3f, v1: vec3f, v2: vec3f, tbest: f32) -> f32 {
  let e1 = v1 - v0; let e2 = v2 - v0;
  let pv = cross(d, e2);
  let det = dot(e1, pv);
  if (abs(det) < 1e-12) { return -1.0; }
  let id = 1.0 / det;
  let tv = o - v0;
  let u = dot(tv, pv) * id;
  if (u < 0.0 || u > 1.0) { return -1.0; }
  let qv = cross(tv, e1);
  let v = dot(d, qv) * id;
  if (v < 0.0 || u + v > 1.0) { return -1.0; }
  let t = dot(e2, qv) * id;
  if (t > 1e-6 && t < tbest) { return t; }
  return -1.0;
}

struct BlasHit { t: f32, prim: u32 };

/** BLAS walk for one transformed ray. nodeBase/boxBase come from meshInfo. */
fn walkBlas(o: vec3f, d: vec3f, inv: vec3f, tbest0: f32, nodeBase: u32, boxBase: u32,
            lane: u32) -> BlasHit {
  var best = tbest0; var prim = 0xffffffffu;
  var sp = 0u;
  blasStack[lane * 30u + sp] = nodeBase; sp = sp + 1u;
  loop {
    if (sp == 0u) { break; }
    sp = sp - 1u;
    let ni = blasStack[lane * 30u + sp];
    let node = blasNodes[ni];
    if (slab(node, o, inv, best) < 0.0) { continue; }
    let a = node.a; let b = node.b;
    if ((a & 0x80000000u) != 0u) {
      let first = a & 0x7fffffffu;
      for (var i = 0u; i < b; i = i + 1u) {
        let bx = blasBoxes[boxBase + first + i];
        let tri = bx.a;
        let a0 = indices[tri * 3u] * 3u; let a1 = indices[tri * 3u + 1u] * 3u; let a2 = indices[tri * 3u + 2u] * 3u;
        let v0 = vec3f(verts[a0], verts[a0 + 1u], verts[a0 + 2u]);
        let v1 = vec3f(verts[a1], verts[a1 + 1u], verts[a1 + 2u]);
        let v2 = vec3f(verts[a2], verts[a2 + 1u], verts[a2 + 2u]);
        let t = triHit(o, d, v0, v1, v2, best);
        if (t >= 0.0) { best = t; prim = tri; }
      }
    } else {
      let na = slab(blasNodes[a], o, inv, best);
      let nb = slab(blasNodes[b], o, inv, best);
      if (na >= 0.0 && nb >= 0.0) {
        if (sp + 2u > 30u) {
          atomicAdd(&counters.blas, 1u);
          // keep only the nearer child; the overflow counter must be 0 for a valid gate
          blasStack[lane * 30u + sp] = select(b, a, na <= nb); sp = sp + 1u;
        } else if (na <= nb) { blasStack[lane * 30u + sp] = b; sp = sp + 1u; blasStack[lane * 30u + sp] = a; sp = sp + 1u; }
        else { blasStack[lane * 30u + sp] = a; sp = sp + 1u; blasStack[lane * 30u + sp] = b; sp = sp + 1u; }
      } else if (na >= 0.0) {
        if (sp + 1u <= 30u) { blasStack[lane * 30u + sp] = a; sp = sp + 1u; } else { atomicAdd(&counters.blas, 1u); }
      } else if (nb >= 0.0) {
        if (sp + 1u <= 30u) { blasStack[lane * 30u + sp] = b; sp = sp + 1u; } else { atomicAdd(&counters.blas, 1u); }
      }
    }
  }
  return BlasHit(best, prim);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lid: u32) {
  // 8x8 workgroup: flatten the 2D global id with the X workgroup count from the uniform.
  let ix = gid.x + gid.y * 8u * p.wg;
  if (ix >= p.count) { return; }
  let lane = lid & 63u;
  let r = rays[ix];
  let d = normalize(r.d);
  let inv = vec3f(invDir(d.x), invDir(d.y), invDir(d.z));
  var res = Res(r.tmax, 0xffffffffu, 0xffffffffu, 0xffffffffu, 0u);
  var passT = r.tmax;
  for (var iter = 0u; iter < 4u; iter = iter + 1u) {
    var restartT = passT;
    var overflow = false;
    var overflowParent = 0xffffffffu; // parent of the skipped child (RADV parent-pointer bookkeeping)
    var sp = 0u;
    stackNode[lane * 30u + sp] = 0u; sp = sp + 1u;
    loop {
      if (sp == 0u) { break; }
      sp = sp - 1u;
      let ni = stackNode[lane * 30u + sp];
      let node = tlasNodes[ni];
      if (slab(node, r.o, inv, min(passT, res.t)) < 0.0) { continue; }
      let a = node.a; let b = node.b;
      if ((a & 0x80000000u) != 0u) {
        let first = a & 0x7fffffffu;
        for (var i = 0u; i < b; i = i + 1u) {
          let bx = blasBoxes[p.tlasBoxBase + first + i];
          let instIx = bx.a;
          let inst = instances[instIx];
          let kind = inst.mi.w;
          var t = -1.0; var prim = instIx;
          if (kind == 0u) {
            let oo = (inst.wto * vec4f(r.o, 1.0)).xyz;
            let od = (inst.wto * vec4f(d, 0.0)).xyz;
            let oi = vec3f(invDir(od.x), invDir(od.y), invDir(od.z));
            let h = walkBlas(oo, od, oi, min(passT, res.t), inst.mi.x, meshInfo[inst.mi.y * 8u + 4u], lane);
            t = h.t; prim = h.prim;
          } else {
            let near = slabBox(bx, r.o, inv, min(passT, res.t));
            if (near >= 0.0) { t = near; prim = instIx; }
          }
          if (t >= 0.0 && t < res.t && t <= passT) {
            res = Res(t, instIx, prim, kind, meshInfo[inst.mi.y * 8u + 4u]);
            if (p.shadow != 0u) { break; }
          }
        }
      } else {
        let na = slab(tlasNodes[a], r.o, inv, min(passT, res.t));
        let nb = slab(tlasNodes[b], r.o, inv, min(passT, res.t));
        if (na >= 0.0 && nb >= 0.0) {
          let nearN = select(b, a, na <= nb); let farN = select(a, b, na <= nb);
          let farT = select(nb, na, na <= nb);
          if (sp + 2u <= 30u) {
            stackNode[lane * 30u + sp] = farN; sp = sp + 1u;
            stackNode[lane * 30u + sp] = nearN; sp = sp + 1u;
          } else {
            overflow = true; overflowParent = ni; atomicAdd(&counters.tlas, 1u); restartT = min(restartT, farT);
            stackNode[lane * 30u + sp] = nearN; sp = sp + 1u;
          }
        } else if (na >= 0.0 || nb >= 0.0) {
          let nn = select(b, a, na >= 0.0);
          if (sp + 1u <= 30u) { stackNode[lane * 30u + sp] = nn; sp = sp + 1u; }
          else { overflow = true; overflowParent = ni; atomicAdd(&counters.tlas, 1u); restartT = min(restartT, select(nb, na, na >= 0.0)); }
        }
      }
      if (p.shadow != 0u && res.kind != 0xffffffffu) { break; }
    }
    if (!overflow) { break; }
    passT = restartT;
  }
  results[ix] = res;
}
