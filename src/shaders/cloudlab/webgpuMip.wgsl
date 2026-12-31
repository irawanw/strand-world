// webgpuMip.wgsl - box-filter mip generator for Cloud Lab RGBA8 3D volumes.
// Input is one mip level view; output is the next level storage view.
struct MipDims { dims: vec4u };

@group(0) @binding(0) var srcTex: texture_3d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> uMip: MipDims;

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let dims = uMip.dims.xyz;
  if (gid.x >= dims.x || gid.y >= dims.y || gid.z >= dims.z) { return; }
  let base = vec3i(gid * 2u);
  var sum = vec4f(0.0);
  for (var z = 0; z < 2; z += 1) {
    for (var y = 0; y < 2; y += 1) {
      for (var x = 0; x < 2; x += 1) {
        sum += textureLoad(srcTex, base + vec3i(x, y, z), 0);
      }
    }
  }
  textureStore(dstTex, vec3i(gid), sum * 0.125);
}
