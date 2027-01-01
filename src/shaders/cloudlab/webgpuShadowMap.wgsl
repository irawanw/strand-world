// webgpuShadowMap.wgsl - A5 sun-transmittance shadow map from the Cloud Lab field.
// Purpose: trace ~24 steps along the sun direction through the SAME 3D density
// field (advect/boundary/detail) that the visible clouds use, producing a
// top-down 512^2 shade map on the ground so ground shadows match the clouds.
// Inputs: uCommon (0: span, origin=formOffset, coeff=extinction/erosion/kind),
// fieldTex (5) + mipSamp (6), lightTex (7) + mipSamp (8), cellsTex (1) +
// cellsSamp (2) via advect/noise3, detailTex (11) + detailSamp (12),
// uTrace (10: timing.x = cloud seconds), uShadowMap (13), shadowOut (14).
// Outputs: rgba16float storage r = shade 0..1 (1 = full cloud shadow).
// Invariants: EACH ping-pong slot covers world XZ [its own centre +- halfExtentKm]
// at size^2 texels (uv from the slot-local row, never the stacked texture row);
// only slot rows [rowStart, rowStart+rowCount) are written, at y + slot offset.
// How to change safely: keep the density/erosion pipeline identical to
// webgpuLayer.wgsl integrate(); never re-implement the height noise in GLSL/WGSL.

struct ShadowMap {
  worldOrigin: vec4f, // originX, originY, originZ (m), halfExtentKm
  sun: vec4f,         // unit sun direction xyz, extinction scale
  band: vec4f,        // rowStart (in the slot), rowCount, slot size (square), slot row offset
  centre: vec4f,      // world XZ (m) of the slot's middle, 0, 0
};

@group(0) @binding(11) var detailTex: texture_3d<f32>;
@group(0) @binding(12) var detailSamp: sampler;
@group(0) @binding(13) var<uniform> uShadowMap: ShadowMap;
@group(0) @binding(14) var shadowOut: texture_storage_2d<rgba16float, write>;

const STEPS: i32 = 24;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let rowStart = i32(uShadowMap.band.x);
  let rowCount = i32(uShadowMap.band.y);
  let n = i32(uShadowMap.band.z);
  let slotY = i32(uShadowMap.band.w);
  let px = vec2i(i32(gid.x), rowStart + i32(gid.y)); // slot-local texel
  if (px.x >= n || px.y >= rowStart + rowCount || px.y >= n) { return; }
  let uv = (vec2f(f32(px.x), f32(px.y)) + 0.5) / f32(n);
  let halfM = uShadowMap.worldOrigin.w * 1000.0;
  let worldXZ = uShadowMap.centre.xy + (uv - vec2f(0.5)) * (2.0 * halfM);
  // Cloud-local km on the world y = 0 plane: the ground lookup (cloudShadowTsl.ts)
  // slides each point down the sun onto this same plane, so shadows sit under
  // their clouds (a start below the plane shifted them ~2.8 km / sun.y downwind).
  let p0 = vec3f((worldXZ.x - uShadowMap.worldOrigin.x) / 1000.0,
    -uShadowMap.worldOrigin.y / 1000.0,
    (worldXZ.y - uShadowMap.worldOrigin.z) / 1000.0);
  let sun = normalize(uShadowMap.sun.xyz);
  let ds = uCommon.span.y / (f32(STEPS) * max(sun.y, 0.08));
  var tau = 0.0;
  for (var i = 0; i < STEPS; i += 1) {
    let t = (f32(i) + 0.5) * ds;
    let p = p0 + sun * t;
    let advP = advect(p);
    var d = textureSampleLevel(fieldTex, fieldSamp, coord(advP), 0.0).r - 0.5;
    if (uTrace.timing.w > 0.5 && abs(d) < 0.28) {
      d = boundary(advP, d, false, advP, 3.0);
    }
    let k = mask(d);
    if (k > 0.0002) { tau += k * uShadowMap.sun.w * ds; }
  }
  let shade = clamp(1.0 - exp(-tau), 0.0, 1.0);
  textureStore(shadowOut, px + vec2i(0, slotY), vec4f(shade, shade, shade, 1.0));
}
