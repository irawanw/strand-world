// bake.wgsl - P3: SI bake.rgen on the P1 two-level BVH. One compute invocation = one texel of one
// hemi-octahedral frame; dispatch z = grid frames (frameOffset selects the row), as SI does.
// Outputs the uncompressed scratch atlas: albedo rgba8 (sqrt(albedo).rgb, AO) and ND rgba16f
// (octEncode(object n), depth, coverage). Shading is SI tri.rchit's untextured branches verbatim.
struct Node { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };
struct Box  { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
struct P    { count: u32, wg: u32, tlasBoxBase: u32, pad: u32 };
struct BakePC { centerRadius: vec4f, grid: u32, res: u32, frameOffset: u32, ss: u32,
                aoRays: u32, aoRange: f32, visRays: u32, p0: u32, p1: u32, p2: u32 };

// X8 step 2: three f32 scratch layers in ONE storage buffer - WebGPU allows only 10
// storage buffers per compute stage and the accel already uses eight. Layer k starts at
// k * (res*res*grid*grid); the packing pass writes each to its rgba8unorm atlas layer.
// [0] albedo (sqrt(alb), AO), [1] ND (oct n, depth, coverage),
// [2] VIS = SI bake.rgen binding 10, ported 1:1: x = a, y = |mean n|, z = b.y, w = b.z.
@group(0) @binding(0) var<storage, read_write> img: array<vec4f>;
@group(0) @binding(3) var<storage, read> blasNodes: array<Node>;
@group(0) @binding(4) var<storage, read> boxes: array<Box>;
@group(0) @binding(5) var<storage, read> verts: array<f32>;
@group(0) @binding(6) var<storage, read> indices: array<u32>;
@group(0) @binding(7) var<storage, read> nrms: array<vec4f>; // xyz normal, w = leafId
@group(0) @binding(8) var<storage, read> instances: array<Inst>;
@group(0) @binding(9) var<storage, read> meshInfo: array<u32>;
@group(0) @binding(10) var<storage, read> tlasNodes: array<Node>;
@group(0) @binding(11) var<uniform> pc: BakePC;

const PI = 3.14159265;
const FLT_MAX = 3.402823466e38;
const MAT_LEAF = 1u;

fn invDir(v: f32) -> f32 { if (v == 0.0) { return FLT_MAX; } return 1.0 / v; }
fn slab(b: Node, o: vec3f, inv: vec3f, tbest: f32) -> f32 {
  let a = (vec3f(b.bmin) - o) * inv; let c = (vec3f(b.bmax) - o) * inv;
  let n = min(a, c); let f = max(a, c);
  let t0 = max(0.0, max(n.x, max(n.y, n.z)));
  let t1 = min(tbest, min(f.x, min(f.y, f.z)));
  if (!(t1 >= t0) || any(a != a) || any(c != c)) { return -1.0; }
  return t0;
}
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
struct Hit { t: f32, inst: u32, prim: u32, u: f32, v: f32 };
const MISS = Hit(1.0e30, 0xffffffffu, 0xffffffffu, 0.0, 0.0);

fn walkBlas(o: vec3f, d: vec3f, inv: vec3f, tbest: f32, nodeBase: u32, boxBase: u32) -> Hit {
  var best = tbest; var res = MISS;
  var stack: array<u32, 32>; var sp = 0u;
  if (sp < 31u) { stack[sp] = nodeBase; sp = sp + 1u; }
  loop {
    if (sp == 0u) { break; }
    sp = sp - 1u; let ni = stack[sp]; let node = blasNodes[ni];
    if (slab(node, o, inv, best) < 0.0) { continue; }
    let a = node.a; let b = node.b;
    if ((a & 0x80000000u) != 0u) {
      let first = a & 0x7fffffffu;
      for (var i = 0u; i < b; i = i + 1u) {
        let tri = boxes[boxBase + first + i].a;
        let i0 = indices[tri * 3u] * 3u; let i1 = indices[tri * 3u + 1u] * 3u; let i2 = indices[tri * 3u + 2u] * 3u;
        let h = triHit(o, d, vec3f(verts[i0], verts[i0 + 1u], verts[i0 + 2u]),
          vec3f(verts[i1], verts[i1 + 1u], verts[i1 + 2u]), vec3f(verts[i2], verts[i2 + 1u], verts[i2 + 2u]), best);
        if (h.t >= 0.0) { best = h.t; res = Hit(h.t, 0u, tri, h.u, h.v); }
      }
    } else {
      let na = slab(blasNodes[a], o, inv, best); let nb = slab(blasNodes[b], o, inv, best);
      if (na >= 0.0 && nb >= 0.0) {
        if (na <= nb) { if (sp < 30u) { stack[sp] = b; sp = sp + 1u; stack[sp] = a; sp = sp + 1u; } }
        else { if (sp < 30u) { stack[sp] = a; sp = sp + 1u; stack[sp] = b; sp = sp + 1u; } }
      } else if (na >= 0.0) { if (sp < 31u) { stack[sp] = a; sp = sp + 1u; } }
      else if (nb >= 0.0) { if (sp < 31u) { stack[sp] = b; sp = sp + 1u; } }
    }
  }
  return res;
}
fn trace(o: vec3f, d: vec3f, tmax: f32) -> Hit {
  let inv = vec3f(invDir(d.x), invDir(d.y), invDir(d.z));
  var res = MISS; res.t = tmax;
  var stack: array<u32, 32>; var sp = 0u;
  if (sp < 31u) { stack[sp] = 0u; sp = sp + 1u; }
  loop {
    if (sp == 0u) { break; }
    sp = sp - 1u; let ni = stack[sp]; let node = tlasNodes[ni];
    if (slab(node, o, inv, res.t) < 0.0) { continue; }
    let a = node.a; let b = node.b;
    if ((a & 0x80000000u) != 0u) {
      let first = a & 0x7fffffffu;
      for (var i = 0u; i < b; i = i + 1u) {
        let bx = boxes[pc.p1 + first + i]; let instIx = bx.a; let inst = instances[instIx];
        let oo = (inst.wto * vec4f(o, 1.0)).xyz; let od = (inst.wto * vec4f(d, 0.0)).xyz;
        let oi = vec3f(invDir(od.x), invDir(od.y), invDir(od.z));
        let h = walkBlas(oo, od, oi, res.t, inst.mi.x, meshInfo[inst.mi.y * 8u + 4u]);
        if (h.t < res.t) { res = Hit(h.t, instIx, h.prim, h.u, h.v); }
      }
    } else {
      let na = slab(tlasNodes[a], o, inv, res.t); let nb = slab(tlasNodes[b], o, inv, res.t);
      if (na >= 0.0 && nb >= 0.0) {
        if (na <= nb) { if (sp < 30u) { stack[sp] = b; sp = sp + 1u; stack[sp] = a; sp = sp + 1u; } }
        else { if (sp < 30u) { stack[sp] = a; sp = sp + 1u; stack[sp] = b; sp = sp + 1u; } }
      } else if (na >= 0.0) { if (sp < 31u) { stack[sp] = a; sp = sp + 1u; } }
      else if (nb >= 0.0) { if (sp < 31u) { stack[sp] = b; sp = sp + 1u; } }
    }
  }
  return res;
}
/** any-hit shadow ray (terminate on first accept). */
fn traceShadow(o: vec3f, d: vec3f, tmax: f32) -> bool {
  let inv = vec3f(invDir(d.x), invDir(d.y), invDir(d.z));
  var stack: array<u32, 32>; var sp = 0u;
  if (sp < 31u) { stack[sp] = 0u; sp = sp + 1u; }
  loop {
    if (sp == 0u) { break; }
    sp = sp - 1u; let ni = stack[sp]; let node = tlasNodes[ni];
    if (slab(node, o, inv, tmax) < 0.0) { continue; }
    let a = node.a; let b = node.b;
    if ((a & 0x80000000u) != 0u) {
      let first = a & 0x7fffffffu;
      for (var i = 0u; i < b; i = i + 1u) {
        let bx = boxes[pc.p1 + first + i]; let inst = instances[bx.a];
        let oo = (inst.wto * vec4f(o, 1.0)).xyz; let od = (inst.wto * vec4f(d, 0.0)).xyz;
        let oi = vec3f(invDir(od.x), invDir(od.y), invDir(od.z));
        if (walkBlas(oo, od, oi, tmax, inst.mi.x, meshInfo[inst.mi.y * 8u + 4u]).t < tmax) { return true; }
      }
    } else {
      let na = slab(tlasNodes[a], o, inv, tmax); let nb = slab(tlasNodes[b], o, inv, tmax);
      if (na >= 0.0 && nb >= 0.0) {
        if (na <= nb) { if (sp < 30u) { stack[sp] = b; sp = sp + 1u; stack[sp] = a; sp = sp + 1u; } }
        else { if (sp < 30u) { stack[sp] = a; sp = sp + 1u; stack[sp] = b; sp = sp + 1u; } }
      } else if (na >= 0.0) { if (sp < 31u) { stack[sp] = a; sp = sp + 1u; } }
      else if (nb >= 0.0) { if (sp < 31u) { stack[sp] = b; sp = sp + 1u; } }
    }
  }
  return false;
}

fn pcg(v0: u32) -> u32 {
  let state = v0 * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn hash2(v: vec2u) -> u32 { return pcg(v.x ^ pcg(v.y + 0x9e3779b9u)); }
fn rnd(s: ptr<function, u32>) -> f32 { *s = pcg(*s); return f32(*s) * (1.0 / 4294967296.0); }
fn cosineSample(n: vec3f, s: ptr<function, u32>) -> vec3f {
  let u1 = rnd(s); let u2 = rnd(s);
  let rr = sqrt(u1); let phi = 6.2831853 * u2;
  let t = normalize(select(cross(n, vec3f(1.0, 0.0, 0.0)), cross(n, vec3f(0.0, 1.0, 0.0)), abs(n.y) < 0.99));
  let b = cross(n, t);
  return normalize(t * (rr * cos(phi)) + b * (rr * sin(phi)) + n * sqrt(max(0.0, 1.0 - u1)));
}
fn uniformSphere(s: ptr<function, u32>) -> vec3f {
  let z = 1.0 - 2.0 * rnd(s); let r = sqrt(max(0.0, 1.0 - z * z));
  let phi = 6.2831853 * rnd(s);
  return vec3f(r * cos(phi), z, r * sin(phi)); // bake.rgen uniformSphere, verbatim
}
fn hemiOctDecode(uv: vec2f) -> vec3f {
  let o = uv * 2.0 - 1.0; let p = vec2f(o.x + o.y, o.x - o.y) * 0.5;
  return normalize(vec3f(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
}
fn octEncode(v0: vec3f) -> vec2f {
  let n = v0 / max(abs(v0.x) + abs(v0.y) + abs(v0.z), 1e-8);
  var p = n.xz;
  if (n.y < 0.0) {
    p = (vec2f(1.0) - abs(p.yx)) * vec2f(select(-1.0, 1.0, p.x >= 0.0), select(-1.0, 1.0, p.y >= 0.0));
  }
  return p * 0.5 + 0.5;
}
fn treeTint(seed: u32, leafiness: f32) -> vec3f { if (seed == 0u) { return vec3f(1.0); } return vec3f(1.0); }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let px = gid.xy;
  if (px.x >= pc.res || px.y >= pc.res) { return; }
  let fi = pc.frameOffset + gid.z;
  if (fi >= pc.grid * pc.grid) { return; }
  let cell = vec2u(fi % pc.grid, fi / pc.grid);
  let C = pc.centerRadius.xyz; let R = pc.centerRadius.w;
  let f = hemiOctDecode(vec2f(cell) / f32(pc.grid - 1u));
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, -1.0), abs(f.y) > 0.999);
  let r = normalize(cross(up, f)); let u = cross(f, r);
  var rng = hash2(px + cell * pc.res);
  var hits = 0u; var alb = vec3f(0.0); var nsum = vec3f(0.0);
  var hsum = 0.0; var aosum = 0.0;
  var vaSum = 0.0; var vbSum = vec3f(0.0); // SI bake.rgen: V(L) = a + b.L
  for (var sy = 0u; sy < pc.ss; sy = sy + 1u) {
    for (var sx = 0u; sx < pc.ss; sx = sx + 1u) {
      let uv = (vec2f(px) + (vec2f(f32(sx), f32(sy)) + 0.5) / f32(pc.ss)) / f32(pc.res);
      let o = C + r * ((uv.x - 0.5) * 2.0 * R) + u * ((uv.y - 0.5) * 2.0 * R) + f * (1.05 * R);
      let h = trace(o, -f, 2.1 * R);
      if (h.inst == 0xffffffffu) { continue; }
      hits = hits + 1u;
      let inst = instances[h.inst];
      let tri = h.prim;
      let i0 = indices[tri * 3u]; let i1 = indices[tri * 3u + 1u]; let i2 = indices[tri * 3u + 2u];
      let bary = vec3f(1.0 - h.u - h.v, h.u, h.v);
      let na = nrms[i0].xyz; let nb = nrms[i1].xyz; let nc = nrms[i2].xyz;
      var n = normalize((inst.otw * vec4f(na * bary.x + nb * bary.y + nc * bary.z, 0.0)).xyz);
      let v0 = vec3f(verts[i0 * 3u], verts[i0 * 3u + 1u], verts[i0 * 3u + 2u]);
      let v1 = vec3f(verts[i1 * 3u], verts[i1 * 3u + 1u], verts[i1 * 3u + 2u]);
      let v2 = vec3f(verts[i2 * 3u], verts[i2 * 3u + 1u], verts[i2 * 3u + 2u]);
      var ng = normalize(cross((inst.otw * vec4f(v1 - v0, 0.0)).xyz, (inst.otw * vec4f(v2 - v0, 0.0)).xyz));
      let underside = dot(ng, -f) > 0.0; // SI tri.rchit: before face-forwarding
      if (dot(n, f) < 0.0) { n = -n; }
      if (dot(ng, f) < 0.0) { ng = -ng; }
      let base = select(vec3f(0.048, 0.088, 0.020), vec3f(0.100, 0.135, 0.052), underside);
      let leaf = inst.mi.y == pc.p0; // leaf mesh index (p0)
      if (leaf) {
        let lr = pcg(u32(nrms[i0].w) * 7919u + h.inst * 104729u + 17u);
        let h1 = f32(lr & 0xFFFFu) / 65535.0; let h2 = f32(lr >> 16u) / 65535.0;
        let hue = mix(vec3f(1.15, 1.0, 0.65), vec3f(0.86, 1.0, 1.18), h1);
        alb = alb + base * hue * mix(0.70, 1.28, h2 * h2);
      } else {
        alb = alb + vec3f(0.105, 0.082, 0.064);
      }
      nsum = nsum + n;
      hsum = hsum + (1.05 - h.t / R);
      let p = o - f * h.t;
      var occ = 0.0;
      for (var a = 0u; a < pc.aoRays; a = a + 1u) {
        let d2 = cosineSample(n, &rng);
        if (traceShadow(p + ng * 0.003, d2, pc.aoRange)) { occ = occ + 1.0; }
      }
      aosum = aosum + (1.0 - occ / f32(max(pc.aoRays, 1u)));
      // Self-shadow in every direction (the sun moves; the tree is rotated): the
      // bake.rgen vis loop, with `vis = !traceShadow` its 1-bit ray payload.
      var va = 0.0; var vb = vec3f(0.0);
      for (var k = 0u; k < pc.visRays; k = k + 1u) {
        let dir = uniformSphere(&rng);
        let side = select(-1.0, 1.0, dot(ng, dir) >= 0.0);
        if (!traceShadow(p + ng * side * 0.003, dir, 2.2 * R)) { va = va + 1.0; vb = vb + dir; }
      }
      let invV = 1.0 / f32(max(pc.visRays, 1u));
      vaSum = vaSum + va * invV;
      vbSum = vbSum + vb * (3.0 * invV);
    }
  }
  let texel = (cell.y * pc.res + px.y) * (pc.grid * pc.res) + cell.x * pc.res + px.x;
  let layerN = pc.res * pc.res * pc.grid * pc.grid;
  if (hits == 0u) {
    img[texel] = vec4f(0.0, 0.0, 0.0, 1.0);
    img[layerN + texel] = vec4f(0.0, 0.0, -1.0, 0.0);
    img[2u * layerN + texel] = vec4f(1.0, 0.5, 0.5, 0.5); // bake.rgen's empty texel
    return;
  }
  let inv = 1.0 / f32(hits);
  img[texel] = vec4f(sqrt(alb * inv), aosum * inv);
  img[layerN + texel] = vec4f(octEncode(normalize(nsum)), hsum * inv, f32(hits) / f32(pc.ss * pc.ss));
  let vb = clamp(vbSum * inv / 3.0 + vec3f(0.5), vec3f(0.0), vec3f(1.0));
  img[2u * layerN + texel] = vec4f(vaSum * inv, clamp(length(nsum) * inv, 0.0, 1.0), vb.y, vb.z);
}
