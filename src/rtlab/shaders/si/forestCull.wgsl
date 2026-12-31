// forestCull.wgsl - F2a-2: GPU frustum + dithered sub-pixel cull for the forest vis pass.
// One thread per forest instance. Accepted indices are appended to `visible` (atomicAdd) and
// the count becomes drawIndexedIndirect's instanceCount. Sub-pixel trees use a stable per-tree
// hash vs a time-varying threshold (golden-ratio frame sequence), so TAA averages the fade
// with NO pop (planner correction 21:14: keep the box, never shrink it).
struct Box { bmin: vec4f, bmax: vec4f };
struct CullCam {
  viewProj: mat4x4f,   // 64 B, same pinhole matrix the forest raster VS uses
  origin: vec4f,       // 16 B
  imageH: f32, tanHalf: f32, count: u32, frame: u32, // 16 B
  flags: vec4f,        // 16 B, flags.x = 1 -> skip cull (identity visible, for measuring pass cost)
};
struct DrawArgs { indexCount: u32, instanceCount: atomic<u32>, firstIndex: u32, baseVertex: u32, firstInstance: u32 };
@group(0) @binding(0) var<uniform> cu: CullCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var<storage, read_write> visible: array<u32>;
@group(0) @binding(3) var<storage, read_write> args: DrawArgs;
fn pcg(v0: u32) -> u32 {
  let state = v0 * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= cu.count) { return; }
  if (cu.flags.x != 0.0) { // measurement: no cull at all, identity list
    visible[i] = i;
    atomicAdd(&args.instanceCount, 1u);
    return;
  }
  let b = boxes[i];
  let c = (b.bmin.xyz + b.bmax.xyz) * 0.5;
  let R = length(b.bmax.xyz - b.bmin.xyz) * 0.5;
  // Planner fix 22:05 (user: near trees missing / sky in crowns): test the bounding SPHERE against
  // the 5 frustum planes (Gribb-Hartmann rows of viewProj). The old centre-point test dropped every
  // near tree whose centre was off-screen or behind the camera while its crown filled the view.
  let m = cu.viewProj;
  let r0 = vec4f(m[0].x, m[1].x, m[2].x, m[3].x); let r1 = vec4f(m[0].y, m[1].y, m[2].y, m[3].y);
  let r2 = vec4f(m[0].z, m[1].z, m[2].z, m[3].z); let r3 = vec4f(m[0].w, m[1].w, m[2].w, m[3].w);
  let c4 = vec4f(c, 1.0);
  let pl = array<vec4f, 5>(r3 + r0, r3 - r0, r3 + r1, r3 - r1, r3 - r2);
  for (var k = 0; k < 5; k++) {
    let p = pl[k];
    if (dot(p, c4) < -R * length(p.xyz)) { return; }
  }
  let dist = max(length(c - cu.origin.xyz), 0.001);
  // User 21:40 split: trees whose box is within (near - band) of the camera are ray-traced by the
  // main kernel (F1 look); the raster takes over from there (15 m overlap band, nearest hit wins).
  let bd = length(max(max(b.bmin.xyz - cu.origin.xyz, cu.origin.xyz - b.bmax.xyz), vec3f(0.0)));
  if (bd < cu.flags.y - 15.0) { return; }
  let rpx = R / dist * (cu.imageH / (2.0 * cu.tanHalf));
  // smoothstep(0.5,1.5): below 0.5 px drop, above 1.5 px keep, between dither-fade.
  let t = clamp((rpx - 0.5), 0.0, 1.0);
  let keep = t * t * (3.0 - 2.0 * t);
  let ph = f32(pcg(i + 1u) & 0xFFFFu) / 65536.0; // stable per-tree phase
  let thr = fract(f32(cu.frame) * 0.6180339887 + ph); // slowly varying threshold
  if (thr > keep) { return; }
  let slot = atomicAdd(&args.instanceCount, 1u);
  visible[slot] = i;
}
