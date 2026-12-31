// computeHit.wgsl - R1c pass C (playbook 4.10 correctness): solid-box hit on the front ids.
// Rays are built from invViewProj of the SAME matrix the raster uses, so id0 and the ray
// cannot disagree. Concatenate common.wgsl FIRST (Box, hitAABB, pcg), then this file.

struct CCam {
  invViewProj: mat4x4f,   // 64 B
  width: f32, height: f32, tMax: f32, dbg: f32,
  sunDir: vec3f, pad0: f32,
};

@group(0) @binding(0) var<uniform> cc: CCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var id0Tex: texture_2d<u32>;
@group(0) @binding(3) var id1Tex: texture_2d<u32>;
@group(0) @binding(4) var outTex: texture_storage_2d<rgba16float, write>;
// Correctness (playbook 4.10): chk[0] = pixels with id0, chk[1] = of those, ray missed id0.
@group(0) @binding(5) var<storage, read_write> chk: array<atomic<u32>, 2>;

fn boxNormal(p: vec3f, b: Box) -> vec3f {
  let c = (b.bmin + b.bmax) * 0.5; let e = (b.bmax - b.bmin) * 0.5; let d = (p - c) / e;
  let a = abs(d);
  if (a.x > a.y && a.x > a.z) { return vec3f(sign(d.x), 0, 0); }
  if (a.y > a.z) { return vec3f(0, sign(d.y), 0); }
  return vec3f(0, 0, sign(d.z));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (f32(gid.x) >= cc.width || f32(gid.y) >= cc.height) { return; }
  let xy = vec2i(gid.xy);
  // Same unprojection as the raster camera (playbook 4.10): ndc -> world via invViewProj.
  let ndc = vec2f((f32(gid.x) + 0.5) / cc.width * 2.0 - 1.0, 1.0 - (f32(gid.y) + 0.5) / cc.height * 2.0);
  let pN = cc.invViewProj * vec4f(ndc, 0.0, 1.0);
  let pF = cc.invViewProj * vec4f(ndc, 1.0, 1.0);
  let o = pN.xyz / pN.w;
  let d = normalize(pF.xyz / pF.w - o);

  let id0 = textureLoad(id0Tex, xy, 0).x;
  var id = id0;
  if (id == 0xffffffffu) { id = textureLoad(id1Tex, xy, 0).x; }

  // Correctness: for every pixel with an id0 (raster hit a solid box), C's ray MUST hit
  // that same box. Count misses only over id0 pixels (playbook 4.10).
  if (id0 != 0xffffffffu) {
    atomicAdd(&chk[0], 1u);
    let b0 = boxes[id0];
    let t0 = hitAABB(o, 1.0 / d, b0.bmin, b0.bmax, cc.tMax);
    if (t0.x > t0.y) { atomicAdd(&chk[1], 1u); }
  }

  var col = vec3f(0.35, 0.5, 0.75);                     // sky
  if (id != 0xffffffffu) {
    let b = boxes[id];
    let t = hitAABB(o, 1.0 / d, b.bmin, b.bmax, cc.tMax);
    if (t.x <= t.y) {
      let n = boxNormal(o + d * t.x, b);
      let c = vec3f(f32(pcg(id) & 255u), f32(pcg(id + 7u) & 255u), f32(pcg(id + 13u) & 255u)) / 255.0;
      col = c * (0.25 + 0.75 * max(dot(n, cc.sunDir), 0.0));
    } else if (d.y < 0.0) { col = vec3f(0.25, 0.3, 0.2); }
  } else if (d.y < 0.0) { col = vec3f(0.25, 0.3, 0.2); }
  if (cc.dbg > 0.5) {                                   // ?dbg=id0: colour by front id hash
    if (id != 0xffffffffu) {
      let hh = pcg(id + 7u);
      col = vec3f(f32(hh & 255u), f32((hh >> 8u) & 255u), f32((hh >> 16u) & 255u)) / 255.0;
    } else { col = vec3f(0.0); }
  }
  textureStore(outTex, xy, vec4f(col, 1.0));
}
