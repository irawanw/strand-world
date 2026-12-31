// trace4.wgsl - R1 REDO f.2: BVH4 primary trace (4 children/node, solid AABBs).
// Concatenate AFTER common.wgsl. Node4 = 2 x array<vec4f,4> (128 B):
//   mn[c].xyz = child AABB min, mn[c].w = meta (bit31 => leaf: low bits = first plant;
//   else internal Node4 index); mx[c].xyz = child AABB max, mx[c].w = leaf count.

@group(0) @binding(0) var<uniform> cam: Cam;
@group(0) @binding(1) var<storage, read> nodes4: array<Node4>;
@group(0) @binding(2) var<storage, read> boxes: array<Box>;
@group(0) @binding(3) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<storage, read_write> stats: array<atomic<u32>, 4>;

// Node4 is declared in common.wgsl (concatenated before this file).
struct Hit { t: f32, id: u32, n: vec3f };

fn boxNormal(p: vec3f, b: Box) -> vec3f {
  let c = (b.bmin + b.bmax) * 0.5; let e = (b.bmax - b.bmin) * 0.5; let d = (p - c) / e;
  let a = abs(d);
  if (a.x > a.y && a.x > a.z) { return vec3f(sign(d.x), 0, 0); }
  if (a.y > a.z) { return vec3f(0, sign(d.y), 0); }
  return vec3f(0, 0, sign(d.z));
}

fn trace(o: vec3f, d: vec3f, tMax: f32) -> Hit {
  var best = Hit(tMax, 0xffffffffu, vec3f(0));
  let invD = 1.0 / d;
  var stack: array<u32, 32>; var sp = 1u; stack[0] = 0u;
  var guard = 0u;
  loop {
    if (sp == 0u || guard >= 2048u) { break; }
    guard += 1u;
    sp -= 1u;
    let nd = nodes4[stack[sp]];
    // Gather the 4 children that pass the slab test, with their hit t.
    var ts = array<f32, 4>(1e30, 1e30, 1e30, 1e30);
    var metas = array<u32, 4>(0u, 0u, 0u, 0u);
    var slots = array<u32, 4>(0u, 0u, 0u, 0u);
    for (var c = 0u; c < 4u; c++) {
      let mn = nd.mn[c].xyz; let mx = nd.mx[c].xyz;
      let ta = (mn - o) * invD; let tb = (mx - o) * invD;
      let tn = min(ta, tb); let tx = max(ta, tb);
      let t0 = max(max(tn.x, tn.y), max(tn.z, 0.0));
      let t1 = min(min(tx.x, tx.y), min(tx.z, best.t));
      if (t0 <= t1) { ts[c] = t0; metas[c] = bitcast<u32>(nd.mn[c].w); slots[c] = c; }
    }
    // Process the 4 hit children nearest-first (simple insertion sort of <=4 elements).
    for (var a = 0u; a < 4u; a++) {
      var bi = a;
      for (var b = a + 1u; b < 4u; b++) { if (ts[b] < ts[bi]) { bi = b; } }
      if (bi != a) {
        let tt = ts[a]; ts[a] = ts[bi]; ts[bi] = tt;
        let mm = metas[a]; metas[a] = metas[bi]; metas[bi] = mm;
        let ss = slots[a]; slots[a] = slots[bi]; slots[bi] = ss;
      }
      let c = slots[a];
      if (ts[a] > best.t) { continue; }
      let met = metas[a];
      if ((met & 0x80000000u) != 0u) {
        let first = met & 0x7fffffffu;
        let count = u32(nd.mx[c].w);
        for (var i = 0u; i < count; i++) {
          let bx = boxes[first + i];
          let tba = (bx.bmin - o) * invD; let tbb = (bx.bmax - o) * invD;
          let tbn = min(tba, tbb); let tbx = max(tba, tbb);
          let bt0 = max(max(tbn.x, tbn.y), max(tbn.z, 0.0));
          let bt1 = min(min(tbx.x, tbx.y), min(tbx.z, best.t));
          if (bt0 <= bt1 && bt0 < best.t) {
            best.t = bt0; best.id = bx.plant; best.n = boxNormal(o + d * bt0, bx);
            // @STATS@ atomicAdd(&stats[1], 1u);
          }
        }
      } else if (met != 0u) {
        stack[sp] = met; sp += 1u;
      }
    }
  }
  // @STATS@ atomicAdd(&stats[0], 1u);
  return best;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let _keepStats = atomicLoad(&stats[0]);
  if (f32(gid.x) >= cam.width || f32(gid.y) >= cam.height) { return; }
  let d = camRay(cam, vec2f(gid.xy) + 0.5 + cam.jitter);
  var tMax = cam.tMax;
  if (d.y < 0.0) { tMax = min(tMax, -cam.pos.y / d.y); }
  let h = trace(cam.pos, d, tMax);
  var col = vec3f(0.35, 0.5, 0.75);
  if (h.id != 0xffffffffu) {
    let c = vec3f(f32(pcg(h.id) & 255u), f32(pcg(h.id + 7u) & 255u), f32(pcg(h.id + 13u) & 255u)) / 255.0;
    col = c * (0.25 + 0.75 * max(dot(h.n, cam.sunDir), 0.0));
  } else if (d.y < 0.0) { col = vec3f(0.25, 0.3, 0.2); }
  textureStore(outTex, vec2i(gid.xy), vec4f(col, 1.0));
}
