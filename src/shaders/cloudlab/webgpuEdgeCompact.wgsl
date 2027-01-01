// webgpuEdgeCompact.wgsl - A4 edge detection + indirect compaction.
// Purpose: after half-res recon, mark half-res texels whose reconstructed cloud
// alpha differs from a 4-neighbour by > 0.08 or whose rayLim (sky/geometry
// class or depth) changes; compact their indices into an indirect list capped
// at 6 % of full-res pixels (4 full-res rays per half-res edge texel).
// Inputs: uScreen (0), reconCol (1, half-res final rgba16float), rayLim (2,
// half-res rayLim r32float), edgeCount (3, atomic counter), edgeList (4, u32
// indices), dispatch (5, indirect dispatch args), edgeMask (6, full-res clear).
// Invariants: edgeCount is zeroed on the CPU before each frame; compact ->
// finish -> clearMask -> edgeTrace run in that order on the same queue.
// How to change safely: keep EDGE_ALPHA / MAX_FRAC in sync with webgpuEdgeTrace
// and the apply edge blend; the list cap bounds the full-res ray budget.

struct Counter { value: atomic<u32> };
struct EdgeList { data: array<u32> };
struct Dispatch { dim: vec3u, pad: u32 };

@group(0) @binding(0) var<uniform> uScreen: Screen;
@group(0) @binding(1) var reconCol: texture_2d<f32>;
@group(0) @binding(2) var rayLim: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> edgeCount: Counter;
@group(0) @binding(4) var<storage, read_write> edgeList: EdgeList;
@group(0) @binding(5) var<storage, read_write> dispatch: Dispatch;
@group(0) @binding(6) var edgeMask: texture_storage_2d<r32float, write>;

const EDGE_ALPHA: f32 = 0.08;
const MAX_FRAC: f32 = 0.06; // <= 6 % of full-res pixels

fn maxEdges() -> u32 {
  return max(1u, u32(f32(u32(uScreen.res.x) * u32(uScreen.res.y) * 4u) * MAX_FRAC));
}

fn packPx(p: vec2i) -> u32 {
  return u32(p.y) * 65536u + u32(p.x);
}

@compute @workgroup_size(8, 8)
fn compact(@builtin(global_invocation_id) gid: vec3u) {
  let hw = i32(uScreen.res.x);
  let hh = i32(uScreen.res.y);
  let px = vec2i(i32(gid.x), i32(gid.y));
  if (px.x >= hw || px.y >= hh) { return; }
  let lim = vec2i(hw - 1, hh - 1);
  let a = textureLoad(reconCol, px, 0).a;
  let l = textureLoad(rayLim, px, 0).y;
  var isEdge = false;
  for (var j = 0; j <= 1; j += 1) {
    for (var i = 0; i <= 1; i += 1) {
      let q = clamp(px + vec2i(i, j), vec2i(0), lim);
      let aq = textureLoad(reconCol, q, 0).a;
      let lq = textureLoad(rayLim, q, 0).y;
      let skyChange = (l >= 1e8) != (lq >= 1e8);
      let depthChange = l < 1e8 && lq < 1e8 && abs(l - lq) > 0.1 * max(l, lq);
      if (abs(a - aq) > EDGE_ALPHA || ((skyChange || depthChange) && max(a, aq) > 0.05)) { isEdge = true; }
    }
  }
  if (isEdge) {
    let idx = atomicAdd(&edgeCount.value, 1u);
    if (idx < maxEdges()) { edgeList.data[idx] = packPx(px); }
  }
}

@compute @workgroup_size(1)
fn finish() {
  let n = min(atomicLoad(&edgeCount.value), maxEdges());
  dispatch.dim = vec3u((n * 4u + 63u) / 64u, 1u, 1u);
}

@compute @workgroup_size(8, 8)
fn clearMask(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= u32(uScreen.res.z) || gid.y >= u32(uScreen.res.w)) { return; }
  textureStore(edgeMask, vec2i(gid.xy), vec4f(0.0, 0.0, 0.0, 0.0));
}
