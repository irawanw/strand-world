// webgpuLens.wgsl - how wet the camera's glass is (module: webgpuCommon + webgpuVolume + webgpuTraceBind + webgpuSky
// + webgpuLayer + this file). Purpose: one invocation a frame reads the cloud at the eye with the cloud's own look
// functions and keeps a running state on the GPU, so nothing is read back.
// Inputs: uCommon/uTrace (this frame's cloud and eye); uLens = dt s, speed m/s, 1 on a teleport (starts dry), 0.
// Outputs: lensOut 1x1 = wetness 0..1, run phase s, thickness of the cloud at the eye 0..1, 0.
// How to change safely: only the WET/DRY rates below; the drops themselves are in shaders/post/lensWater.wgsl.
struct LensState { v: vec4f };
@group(0) @binding(14) var detailTex: texture_3d<f32>;
@group(0) @binding(15) var detailSamp: sampler;
@group(0) @binding(19) var<storage, read_write> lens: LensState;
@group(0) @binding(20) var lensOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(21) var<uniform> uLens: vec4f;

const WET_S: f32 = 2.6;  // to soaked in thick cloud, standing still
const DRY_S: f32 = 9.0;  // to clear glass outside it

@compute @workgroup_size(1)
fn main() {
  let p = advect(uTrace.eye.xyz);
  let uv = coord(p);
  var k = 0.0;
  // a deck repeats for ever to the sides (webgpuLayer.wgsl intersect): only its height bounds it
  let side = blanket() || (all(uv.xz > vec2f(0.0)) && all(uv.xz < vec2f(1.0)));
  if (side && uv.y > 0.0 && uv.y < 1.0) {
    let d = textureSampleLevel(fieldTex, fieldSamp, uv, 0.0).r - 0.5;
    k = mask(boundary(p, d, false, p, 1.5));
  }
  let dt = clamp(uLens.x, 0.0, 0.1);
  let wind = 1.0 + min(uLens.y, 60.0) / 30.0;
  var wet = select(lens.v.x, 0.0, uLens.z > 0.5);
  let thick = smoothstep(0.15, 0.7, k);
  wet = clamp(wet + dt * (thick * wind / WET_S - (1.0 - thick) * (0.6 + 0.4 * wind) / DRY_S), 0.0, 1.0);
  // the phase wraps so far out that half floats keep its steps small
  let run = fract((lens.v.y + dt * (0.35 + 0.65 * wet) * wind) / 64.0) * 64.0;
  lens.v = vec4f(wet, run, mix(lens.v.z, thick, 1.0 - exp(-4.0 * dt)), 0.0);
  textureStore(lensOut, vec2i(0), lens.v);
}
