// webgpuScreenCommon.wgsl - Screen uniform and ray/depth helpers for the
// screen-space cloud passes (trace, reconstruct, full-res upsample).
// Purpose: one definition of the Screen uniform block and the camera-ray /
// depth-linearisation math so trace (webgpuScreen.wgsl), reconstruct
// (webgpuRecon.wgsl) and apply (webgpuApply.wgsl) cannot drift apart.
// Inputs: none (declarations and pure helpers only; no bindings).
// Outputs: struct Screen; viewZFromDepth, halfNdc, worldRay, blockDepth,
// a2Depth, crWeights, crRow, sampleCatmull, cellParity, cellTraced, stableJitter.
// Invariants: Screen is packed by cloudScreenWebGpu.ts in this exact order
// (2 mat4 + 7 vec4 = 240 B); half-res texel centres map with y down so row 0
// is the top of the screen; standard WebGPU depth 0..1 (no reverse, no log);
// sky is d >= SKY_D, the cleared depth: with the near plane at 0.3 m, land 12 km off is already at 0.99999.
// How to change safely: change the struct layout and the TS packer together;
// never duplicate the ray math in a caller - add a helper here instead.

const SKY_D: f32 = 1.0;

// 1 = the cloud hides what lies behind it: nearly opaque, and nearer than both depths (km) being compared.
// Two texels of such a cloud belong together whatever land is behind them.
fn veil(alpha: f32, cloudKm: f32, landKm: f32) -> f32 {
  return (1.0 - smoothstep(0.04, 0.35, alpha)) * step(cloudKm, 0.85 * landKm);
}

// The world ends short of the camera's far plane: share by which land `km` along a ray has turned into sky.
fn landEnd(km: f32, rdY: f32, farM: f32) -> f32 {
  return smoothstep(0.86, 0.98, km * 1000.0 * sqrt(max(1.0 - rdY * rdY, 0.0)) / farM);
}
// Where a cloud ray stops, km: at the land, and ever farther behind it as the land turns into sky.
fn rayEndKm(km: f32, rdY: f32, farM: f32) -> f32 {
  return min(km / max(1.0 - landEnd(km, rdY, farM), 1e-3), 1e4);
}

struct Screen {
  invViewProj: mat4x4f,  // clip -> world metres from this frame's eye
  prevViewProj: mat4x4f, // world metres from this frame's eye -> last frame's clip
  camKm: vec4f,    // cloud-local eye xyz in km, 0 (same eye the map passes)
  camWorld: vec4f, // world eye xyz, 0
  camFwd: vec4f,   // world camera forward xyz, 0
  res: vec4f,      // halfW, halfH, fullW, fullH
  frame: vec4f,    // frame index, near m, far m, 0
  mode: vec4f,     // Bayer cell 0..3, mode (0 normal, 1 reset, 2 skip trace), 0, staticCam
  motion: vec4f,   // reserved (zero): wind reprojection disabled, smears still camera
};

// Standard WebGPU depth 0..1 -> positive view-space distance along camera forward.
fn viewZFromDepth(d: f32, near: f32, far: f32) -> f32 {
  return near * far / max(far - d * (far - near), 1e-6);
}

// NDC (x right, y up) of a half-res texel centre.
fn halfNdc(px: vec2f, halfRes: vec2f) -> vec4f {
  return vec4f((px + 0.5) / halfRes * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 1.0, 1.0);
}

// Unit world ray through an NDC point (w = 1). invVP starts at the eye, not at the world's origin: 48 km out
// the two large numbers that cancelled here left 1 % of error, and the sky came out in blocks.
fn worldRay(ndc: vec4f, invVP: mat4x4f) -> vec3f {
  let wf = invVP * ndc;
  return normalize(wf.xyz / wf.w);
}

// vec2f(nearest, farthest) depth of the 2x2 full-res block behind one half-res
// texel. A2: a texel holding ANY sky full-res pixel (farthest = 1.0) traces to
// infinity so leaf gaps see the cloud behind them (rayLim = 1e9, SKY class);
// an all-geometry block uses the nearest depth so a ridge never leaks cloud.
fn blockDepth(tex: texture_depth_multisampled_2d, halfPx: vec2i, fullMax: vec2i) -> vec2f {
  let full = halfPx * 2;
  var dmin = 1.0;
  var dmax = 0.0;
  for (var oy = 0; oy < 2; oy += 1) {
    for (var ox = 0; ox < 2; ox += 1) {
      let p = min(full + vec2i(ox, oy), fullMax);
      for (var s = 0; s < 4; s += 1) {
        let d = textureLoad(tex, p, s);
        dmin = min(dmin, d);
        dmax = max(dmax, d);
      }
    }
  }
  return vec2f(dmin, dmax);
}

// Depth one half-res texel traces to. A texel holding sky AND geometry that is
// nearer than the cloud layer's entry along this ray (crown leaves under the
// cloud base) traces to infinity (returns 1.0 = SKY class): its leaf pixels get
// no cloud anyway (webgpuApply.wgsl rule (c): outside and nearer than entry),
// and its gap pixels then show the traced cloud behind the crown instead of
// the coarse equirect map. Otherwise the nearest depth, so a far ridge inside
// the cloud layer (or a camera inside/above it) never leaks cloud onto rock.
// rd: world ray of the texel; camKmY: cloud-local eye height km (< 0 = below
// the layer base); cosFwd: dot(rd, camera forward).
fn a2Depth(tex: texture_depth_multisampled_2d, halfPx: vec2i, fullMax: vec2i,
    rd: vec3f, camKmY: f32, cosFwd: f32, near: f32, far: f32) -> f32 {
  let b = blockDepth(tex, halfPx, fullMax);
  if (b.y < SKY_D || b.x >= SKY_D || camKmY >= 0.0) { return b.x; }
  let entryKm = select(1e9, -camKmY / max(rd.y, 1e-4), rd.y > 1e-4);
  let geoKm = viewZFromDepth(b.x, near, far) / max(cosFwd, 1e-4) / 1000.0;
  return select(b.x, 1.0, geoKm < entryKm);
}

// 2x2 Bayer checkerboard cell parity: cell 0:(0,0), 1:(1,1), 2:(1,0),
// 3:(0,1). A normal frame traces only pixels whose (x&1, y&1) match the cell;
// a reset frame traces every pixel.
fn cellParity(cell: i32) -> vec2i {
  return vec2i((((cell >> 1) & 1) ^ (cell & 1)), cell & 1);
}

fn cellTraced(cell: i32, px: vec2i) -> bool {
  let c = cellParity(cell);
  return ((px.x & 1) == c.x) && ((px.y & 1) == c.y);
}

// Catmull-Rom cubic weights (a = -0.5), for 16-tap separable history sampling
// when the camera moves (Jimenez 2016, "High Quality Temporal Supersampling",
//sec. "Catmull-Rom Filtering"). Bilinear history resampling blurs the cloud
// every frame and compounds over ~10 accumulated frames.
fn crWeights(t: f32) -> vec4f {
  let t2 = t * t;
  let t3 = t2 * t;
  return vec4f(
    -0.5 * t3 + t2 - 0.5 * t,
     1.5 * t3 - 2.5 * t2 + 1.0,
    -1.5 * t3 + 2.0 * t2 + 0.5 * t,
     0.5 * t3 - 0.5 * t2
  );
}

fn crRow(t: texture_2d<f32>, p: vec2i, wx: vec4f, lim: vec2i) -> vec4f {
  return textureLoad(t, clamp(p + vec2i(-1, 0), vec2i(0), lim), 0) * wx.x +
    textureLoad(t, clamp(p, vec2i(0), lim), 0) * wx.y +
    textureLoad(t, clamp(p + vec2i(1, 0), vec2i(0), lim), 0) * wx.z +
    textureLoad(t, clamp(p + vec2i(2, 0), vec2i(0), lim), 0) * wx.w;
}

fn sampleCatmull(t: texture_2d<f32>, uv: vec2f, size: vec2f, lim: vec2i) -> vec4f {
  let f = uv * size - vec2f(0.5);
  let i = vec2i(floor(f));
  let wx = crWeights(fract(f.x));
  let wy = crWeights(fract(f.y));
  return crRow(t, i + vec2i(0, -1), wx, lim) * wy.x +
    crRow(t, i, wx, lim) * wy.y +
    crRow(t, i + vec2i(0, 1), wx, lim) * wy.z +
    crRow(t, i + vec2i(0, 2), wx, lim) * wy.w;
}

// Stable per-texel trace jitter for temporal accumulation (A1).
// Spatial term = per-texel white phase (PCG hash of px; isotropic, so no
// vertical/diagonal grating bands like IGN on the 2x coarser grid).
// Temporal term = R2 low-discrepancy sequence (Roberts 2018, "The R2
// Sequence", golden-ratio increment 0.754877666) indexed by frame >> 2 (the
// per-texel trace count: one half-res texel is traced once every 4 frames by
// the 2x2 Bayer interleave), so 16 consecutive samples of ONE texel get 16
// uniformly spread offsets and converge instead of re-rolling white noise.
fn stableJitter(px: vec2i, frame: i32, halfW: i32) -> f32 {
  var s = u32(px.x) * 747796405u + u32(px.y) * 2891336453u + 277803737u;
  s = s * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  let phase = f32((w >> 8u) & 0xffffu) / 65536.0;
  let t = fract(0.5 + f32((frame >> 2) & 15) * 0.754877666);
  return fract(phase + t);
}
