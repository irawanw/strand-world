// webgpuTraceBind.wgsl - Cloud Lab trace compute bindings 5..12.
// Included after webgpuCommon + webgpuVolume and before webgpuSky/webgpuLayer.

@group(0) @binding(5) var fieldTex: texture_3d<f32>;
@group(0) @binding(6) var fieldSamp: sampler;
@group(0) @binding(7) var lightTex: texture_3d<f32>;
@group(0) @binding(8) var lightSamp: sampler;
@group(0) @binding(9) var mapOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var<uniform> uTrace: Trace;
