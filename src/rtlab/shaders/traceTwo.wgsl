// traceTwo.wgsl - R1 REDO f.3: two-level BVH (TLAS cells -> BLAS plants), solid AABB.
// Concatenate AFTER common.wgsl. Nodes are common.wgsl Node (32 B):
//   Internal: a=left,b=right (absolute). BLAS leaf: a=first|0x80000000,b=count.
//   TLAS leaf: a=cellDescIndex|0x40000000, b=1; cellDesc[idx] = [blasRoot, firstBox,count,pad].

@group(0) @binding(0) var<uniform> cam: Cam;
@group(0) @binding(1) var<storage, read> nodes: array<Node>;
@group(0) @binding(2) var<storage, read> boxes: array<Box>;
@group(0) @binding(3) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<storage, read_write> stats: array<atomic<u32>, 4>;
@group(0) @binding(5) var<storage, read> cellDesc: array<u32>;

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
  var stack: array<u32, 64>; var sp = 1u; stack[0] = 0u;
  var visits = 0u; var guard = 0u;
  loop {
    if (sp == 0u || guard >= 4096u) { break; }
    guard += 1u;
    sp -= 1u;
    let n = nodes[stack[sp]];
    visits += 1u;
    let t = hitAABB(o, invD, n.bmin, n.bmax, best.t);
    if (t.x > t.y) { continue; }
    if ((n.a & 0x80000000u) != 0u) {                    // BLAS leaf: test its boxes
      let first = n.a & 0x7fffffffu;
      for (var i = 0u; i < n.b; i++) {
        let bx = boxes[first + i];
        let tb = hitAABB(o, invD, bx.bmin, bx.bmax, best.t);
        if (tb.x <= tb.y && tb.x < best.t) {
          best.t = tb.x; best.id = bx.plant; best.n = boxNormal(o + d * tb.x, bx);
          // @STATS@ atomicAdd(&stats[1], 1u);
        }
      }
    } else if ((n.a & 0x40000000u) != 0u) {              // TLAS leaf: descend into the cell BLAS
      let di = n.a & 0x3fffffffu;
      let root = cellDesc[di * 4u];
      if (sp < 62u && root != stack[sp]) { stack[sp] = root; sp += 1u; }
    } else {                                             // internal: push nearer child first
      let l = nodes[n.a]; let r = nodes[n.b];
      let tl = hitAABB(o, invD, l.bmin, l.bmax, best.t);
      let tr = hitAABB(o, invD, r.bmin, r.bmax, best.t);
      let hl = tl.x <= tl.y; let hr = tr.x <= tr.y;
      if (hl && hr) {
        if (sp < 62u) {
          if (tl.x < tr.x) { stack[sp] = n.b; stack[sp + 1u] = n.a; }
          else { stack[sp] = n.a; stack[sp + 1u] = n.b; }
          sp += 2u;
        }
      } else if (hl) { if (sp < 63u) { stack[sp] = n.a; sp += 1u; } }
      else if (hr) { if (sp < 63u) { stack[sp] = n.b; sp += 1u; } }
    }
  }
  // @STATS@ atomicAdd(&stats[0], visits);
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
  if (cam.pad0 > 0.5) { let v = min(f32(0.0) / 64.0, 1.0); col = vec3f(v, v * 0.5, 1.0 - v); }
  textureStore(outTex, vec2i(gid.xy), vec4f(col, 1.0));
}
