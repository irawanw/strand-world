// webgpuEdgeTrace.wgsl - A4 full-res edge rays (4 jittered rays per edge texel).
// Purpose: dispatched indirectly from the compacted edge list; one invocation
// per candidate FULL-res pixel, tracing the SAME Cloud Lab integrate()/
// scatter()/boundary() look functions at full resolution where the half-res
// cloud/geometry edge needs sharpness.
// Inputs: full TRACE_SHADER bindings (uCommon, volumes, detail, sceneDepth 11,
// uScreen 13) plus edgeList (16, packed half-res texel indices), edgeFull (17,
// full-res rgba16float), edgeMask (18, full-res r32float validity).
// Invariants: 4 consecutive invocations share one half-res texel (li / 4),
// so each compacted edge texel gets 4 distinct full-res jittered rays;
// non-edge pixels return without writing and their mask was cleared beforehand.
// How to change safely: keep packPx() and the 4x grouping in sync with
// webgpuEdgeCompact.wgsl; never copy look maths here - edit webgpuLayer.wgsl.

struct EdgeList { data: array<u32> };

@group(0) @binding(11) var sceneDepth: texture_depth_multisampled_2d;
@group(0) @binding(13) var<uniform> uScreen: Screen;
@group(0) @binding(14) var detailTex: texture_3d<f32>;
@group(0) @binding(15) var detailSamp: sampler;
@group(0) @binding(16) var<storage, read> edgeList: EdgeList;
@group(0) @binding(17) var edgeFull: texture_storage_2d<rgba16float, write>;
@group(0) @binding(18) var edgeMask: texture_storage_2d<r32float, write>;

fn packPx(p: vec2i) -> u32 {
  return u32(p.y) * 65536u + u32(p.x);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let li = gid.x;
  let fw = u32(uScreen.res.z);
  let fh = u32(uScreen.res.w);
  if (li >= fw * fh) { return; }
  let px = vec2i(i32(li % fw), i32(li / fw));
  let halfPx = px / 2;
  if (edgeList.data[li / 4u] != packPx(halfPx)) { return; }

  // Full-res MSAA depth (same nearest-geometry rule as apply).
  var d = 1.0;
  for (var s = 0; s < 4; s += 1) { d = min(d, textureLoad(sceneDepth, px, s)); }
  let ndc = vec4f((vec2f(f32(px.x), f32(px.y)) + 0.5) /
    vec2f(f32(fw), f32(fh)) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 1.0, 1.0);
  let rd = worldRay(ndc, uScreen.invViewProj);
  let viewZ = viewZFromDepth(d, uScreen.frame.y, uScreen.frame.z);
  let cosFwd = max(dot(rd, uScreen.camFwd.xyz), 1e-4);
  var tMaxKm = 1e9;
  if (d < SKY_D) { tMaxKm = rayEndKm(viewZ / cosFwd / 1000.0, rd.y, uScreen.frame.z); }
  let mu = clamp(dot(rd, uCommon.sun.xyz), -1.0, 1.0);
  let air = skyAir(rd, uTrace.astroSun.xyz);
  // Per-full-res-pixel stable jitter + 16-frame R2 cycle (A1).
  var h = u32(px.x) * 747796405u + u32(px.y) * 2891336453u + 277803737u;
  h = h * 747796405u + 2891336453u;
  let w = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  let phase = f32((w >> 8u) & 0xffffu) / 65536.0;
  let jitter = fract(phase + fract(0.5 + f32(i32(uScreen.frame.x) & 15) * 0.754877666));
  let tPass = select(tMaxKm, min(tMaxKm, 12.0), blanket());
  let out = integrate(rd, mu, jitter, air, tPass);
  textureStore(edgeFull, px, out.col);
  textureStore(edgeMask, px, vec4f(1.0, 0.0, 0.0, 0.0));
}
