// cull.wgsl - R1c 4.10 step 3: GPU frustum + sub-pixel cull -> drawIndexedIndirect.
// Concatenate common.wgsl FIRST (Box), then this file. One thread per plant; accepted
// plants are appended to `visible` via atomicAdd, and the count is the indirect instanceCount.

struct CullCam {
  viewProj: mat4x4f,   // 64 B (same matrix the raster uses)
  origin: vec3f, pad: f32,
  imageH: f32, tanHalf: f32, count: u32, pad2: u32,
};
struct DrawArgs {
  indexCount: u32,
  instanceCount: atomic<u32>,
  firstIndex: u32,
  baseVertex: u32,
  firstInstance: u32,
};

@group(0) @binding(0) var<uniform> cu: CullCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var<storage, read_write> visible: array<u32>;
@group(0) @binding(3) var<storage, read_write> args: DrawArgs;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= cu.count) { return; }
  let b = boxes[i];
  let c = (b.bmin + b.bmax) * 0.5;
  let clip = cu.viewProj * vec4f(c, 1.0);
  if (clip.w <= 0.0) { return; }                       // behind the camera
  let ndc = clip.xyz / clip.w;
  // f32 depth at 1400 m can land just over 1.0 (far-plane rounding); allow a small eps.
  if (abs(ndc.x) > 1.1 || abs(ndc.y) > 1.1 || ndc.z < -0.01 || ndc.z > 1.01) { return; }
  // Sub-pixel: projected radius < 0.5 px -> the ground canopy carries it (A7).
  let dist = length(c - cu.origin);
  let R = length(b.bmax - b.bmin) * 0.5;
  let rpx = R / max(dist, 0.001) * (cu.imageH / (2.0 * cu.tanHalf));
  if (rpx < 0.5) { return; }
  let slot = atomicAdd(&args.instanceCount, 1u);
  visible[slot] = i;
}
