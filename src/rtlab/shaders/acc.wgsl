// acc.wgsl - R2 rung d: accumulate one marched frame into an f32 storage buffer.
// One invocation per pixel; no atomics needed (each pixel is written by exactly one thread).
struct P { width: u32, height: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var frameTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> acc: array<vec4f>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.width || gid.y >= p.height) { return; }
  let i = gid.y * p.width + gid.x;
  acc[i] = acc[i] + textureLoad(frameTex, vec2i(gid.xy), 0);
}
