// webgpuField.wgsl - Cloud Lab density-field 3D bake in WGSL compute.
// Ported from Cloud Lab bake.glsl BUILD_FIELD (MIT, Copyright (c) 2026 Lovis Odin).
// Module pieces: webgpuCommon + webgpuVolume + this file. Binding 5 = mip 0 output.

@group(0) @binding(5) var outField: texture_storage_3d<rgba8unorm, write>;

fn sampleFieldVolume(uv: vec3f) -> vec4f {
  let raw = structure(world(uv));
  let edge = abs(uv - vec3f(0.5));
  let hardWall = max(max(edge.x, edge.z), edge.y);
  let wall = select(hardWall, edge.y, blanket());
  let f = mix(raw, -0.5, sstep(0.456, 0.498, wall));
  return vec4f(sat(f + 0.5), mask(f), 0.0, 1.0);
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let dims = vec3u(uCommon.grid.xyz);
  if (gid.x >= dims.x || gid.y >= dims.y || gid.z >= dims.z) { return; }
  let uv = (vec3f(gid) + vec3f(0.5)) / vec3f(dims);
  textureStore(outField, vec3i(gid), sampleFieldVolume(uv));
}
