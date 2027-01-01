// webgpuRecon.wgsl - temporal accumulation for the half-res screen cloud trace (A1 FIX2 + A2).
// Purpose: one invocation per HALF-res pixel. Accumulates history with Salvi
// 2016 variance clipping and a stable R2 jitter sequence. A STATIC camera
// (viewProj == prevViewProj within 1e-6, uScreen.mode.w = 1) reads history at
// the SAME texel with NO resample (kills compounding bilinear resample blur);
// a MOVING camera uses a 16-tap separable Catmull-Rom fetch (Jimenez 2016).
// Each history texel carries its accumulated sample count n (rgba32float.z);
// the traced-pixel blend is max(1/(n+1), ACCUM_ALPHA) so a texel converges
// fast and never smears. History is rejected on rayLim class or >10 % depth
// mismatch (unless the cloud itself hides the land, veil()), and geometry nearer than 2 km is never accumulated. Wind
// reprojection is OFF (smears a still camera).
// Inputs: uScreen (0: Screen); sceneDepth (1, multisampled); curCol/zCur
// (2,3: this frame's traced colour and cloud depth km); prevCol/prevZ (4,5:
// history; prevZ.xy = cloud z km, rayLim km; prevZ.z = sample count n);
// outCol/outZ (6,7: outZ rgba32float = cloud z, rayLim, n, 0); rayLimOut (8).
// Mode 0 traces a Bayer cell, 1 traces all (reset), 2 skips the trace pass,
// 3 traces a checkerboard of parity mode.x with history (moving camera:
// MOVE_ALPHA floor, MOVE_CLIP_K clip).
// Invariants: prevZ.x is km along the ray; storage writes are clear-only;
// lookup is textureLoad only (no sampler); clear rays (rayLim = 1e9) use a
// representative 10 km depth for reprojection.
// A2: rayLim uses the nearest depth of the 2x2 block across all 4 MSAA samples
// (leaf-containing texels stay GEOMETRY), and rejected history NEVER falls back
// to a single raw jittered sample: geometry gets no cloud, sky gets the 3x3 mean.
// How to change safely: keep Screen packing and sampling helpers in
// webgpuScreenCommon.wgsl; ACCUM_ALPHA, CLIP_K, NEAR_NO_ACCUM_KM are knobs.

@group(0) @binding(0) var<uniform> uScreen: Screen;
@group(0) @binding(1) var sceneDepth: texture_depth_multisampled_2d;
@group(0) @binding(2) var curCol: texture_2d<f32>;
@group(0) @binding(3) var zCur: texture_2d<f32>;
@group(0) @binding(4) var prevCol: texture_2d<f32>;
@group(0) @binding(5) var prevZ: texture_2d<f32>;
@group(0) @binding(6) var outCol: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var outZ: texture_storage_2d<rgba32float, write>;
@group(0) @binding(8) var rayLimOut: texture_storage_2d<r32float, write>;

const ACCUM_ALPHA: f32 = 0.016;      // blend floor (max(1/(n+1), ACCUM_ALPHA))
const CLIP_K: f32 = 2.50;            // variance-clipping gamma (wind off: wider gate avoids edge noise)
const NEAR_NO_ACCUM_KM: f32 = 2.0;   // geometry nearer than 2 km: no history
const DEPTH_REJECT: f32 = 0.10;      // > 10 % geometry depth change rejects history
const MOVE_ALPHA: f32 = 0.2;         // mode 3 (moving, every pixel traced): blend floor
const MOVE_CLIP_K: f32 = 1.25;       // mode 3: tight clip so resampled history cannot smear

fn loadClamped(t: texture_2d<f32>, p: vec2i, lim: vec2i) -> vec4f {
  return textureLoad(t, clamp(p, vec2i(0), lim), 0);
}

fn sampleBilinear(t: texture_2d<f32>, uv: vec2f, size: vec2f, lim: vec2i) -> vec4f {
  let f = uv * size - vec2f(0.5);
  let i0 = vec2i(floor(f));
  let w = fract(f);
  let c00 = loadClamped(t, i0, lim);
  let c10 = loadClamped(t, i0 + vec2i(1, 0), lim);
  let c01 = loadClamped(t, i0 + vec2i(0, 1), lim);
  let c11 = loadClamped(t, i0 + vec2i(1, 1), lim);
  return mix(mix(c00, c10, w.x), mix(c01, c11, w.x), w.y);
}

struct NbStats {
  mean: vec4f,
  sigma: vec4f,
  zmin: f32,
  zmax: f32,
  zmean: f32,
};

// 3x3 statistics of THIS frame's traced samples around px (traced-lattice spacing 2).
fn tracedLattice(px: vec2i, cell: i32, lim: vec2i) -> vec2i {
  let cp = cellParity(cell);
  let p0 = px + vec2i((px.x & 1) ^ cp.x, (px.y & 1) ^ cp.y);
  var q = p0;
  if (q.x > lim.x) { q.x = p0.x - 2; }
  if (q.y > lim.y) { q.y = p0.y - 2; }
  return clamp(q, vec2i(0), lim);
}

fn nbStats(base: vec2i, lim: vec2i) -> NbStats {
  var s = vec4f(0.0);
  var s2 = vec4f(0.0);
  var zmin = 1e9;
  var zmax = -1e9;
  var zsum = 0.0;
  for (var j = -1; j <= 1; j += 1) {
    for (var i = -1; i <= 1; i += 1) {
      let q = clamp(base + vec2i(i, j) * 2, vec2i(0), lim);
      let c = textureLoad(curCol, q, 0);
      let z = textureLoad(zCur, q, 0).x;
      s += c;
      s2 += c * c;
      zmin = min(zmin, z);
      zmax = max(zmax, z);
      zsum += z;
    }
  }
  let m = s / 9.0;
  let sd = sqrt(max(vec4f(0.0), s2 / 9.0 - m * m));
  return NbStats(m, sd, zmin, zmax, zsum / 9.0);
}

// The same over a checkerboard frame (mode 3): the traced texels round px under one Gaussian, so a traced texel
// and the untraced one beside it see the same cloud. Any difference between the two draws combs along the edges.
fn nbChecker(px: vec2i, on: bool, lim: vec2i) -> NbStats {
  var s = vec4f(0.0);
  var s2 = vec4f(0.0);
  var zmin = 1e9;
  var zmax = -1e9;
  var zsum = 0.0;
  var n = 0.0;
  for (var j = -2; j <= 2; j += 1) {
    for (var i = -2; i <= 2; i += 1) {
      if (((abs(i + j) & 1) == 0) != on) { continue; }
      let q = px + vec2i(i, j);
      if (any(q < vec2i(0)) || any(q > lim)) { continue; }
      let w = exp(-0.5 * f32(i * i + j * j));
      let c = textureLoad(curCol, q, 0);
      let z = textureLoad(zCur, q, 0).x;
      s += c * w;
      s2 += c * c * w;
      zmin = min(zmin, z);
      zmax = max(zmax, z);
      zsum += z * w;
      n += w;
    }
  }
  let m = s / n;
  return NbStats(m, sqrt(max(vec4f(0.0), s2 / n - m * m)), zmin, zmax, zsum / n);
}

// Reproject into last frame's half-res uv (NO cloud wind). Clear rays use a
// representative 10 km cloud depth. Returns vec3f(uv, valid).
fn reprojectUv(px: vec2i, pzRaw: f32) -> vec3f {
  let pz = min(pzRaw, 10.0);
  let rd = worldRay(halfNdc(vec2f(f32(px.x), f32(px.y)), uScreen.res.xy),
    uScreen.invViewProj);
  let p = rd * pz * 1000.0;
  let clip = uScreen.prevViewProj * vec4f(p, 1.0);
  if (clip.w <= 1e-6) { return vec3f(-1.0, -1.0, 0.0); }
  let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + vec2f(0.5);
  let inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
  return vec3f(uv, select(0.0, 1.0, inside));
}

// Reject history whose rayLim class differs or whose geometry depth differs
// by > 10 %. Nearest texel avoids mixing 1e9 sky with finite depth.
fn classOk(q: vec2i, rayLim: f32) -> bool {
  let prevLim = textureLoad(prevZ, q, 0).y;
  let prevSky = prevLim >= 1e8;
  let curSky = rayLim >= 1e8;
  if (prevSky != curSky) { return false; }
  if (curSky) { return true; }
  return abs(prevLim - rayLim) <= DEPTH_REJECT * rayLim;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let hw = i32(uScreen.res.x);
  let hh = i32(uScreen.res.y);
  let px = vec2i(i32(gid.x), i32(gid.y));
  if (px.x >= hw || px.y >= hh) { return; }
  let lim = vec2i(hw - 1, hh - 1);
  let fullMax = vec2i(i32(uScreen.res.z) - 1, i32(uScreen.res.w) - 1);
  let small = vec2f(f32(hw), f32(hh));
  // A2: mixed sky/leaf blocks are SKY class (1e9) and trace to infinity.
  let rdA = worldRay(halfNdc(vec2f(f32(px.x), f32(px.y)), uScreen.res.xy),
    uScreen.invViewProj);
  let d = a2Depth(sceneDepth, px, fullMax, rdA, uScreen.camKm.y,
    dot(rdA, uScreen.camFwd.xyz), uScreen.frame.y, uScreen.frame.z);
  let viewZKm = viewZFromDepth(d, uScreen.frame.y, uScreen.frame.z) / 1000.0;
  let rayLim = select(viewZKm, 1e9, d >= SKY_D);
  textureStore(rayLimOut, px, vec4f(rayLim, 0.0, 0.0, 0.0));
  let cell = i32(uScreen.mode.x);
  let mode = i32(uScreen.mode.y);
  let staticCam = uScreen.mode.w > 0.5;
  let reset = mode == 1;
  let moving = mode == 3;
  let checkerOn = ((px.x + px.y + cell) & 1) == 0;
  let traced = reset || (moving && checkerOn) || (mode == 0 && cellTraced(cell, px));
  let zCurPair = textureLoad(zCur, px, 0).xy;
  let zCurPx = zCurPair.x;
  let entryKm = zCurPair.y; // cloud entry km (0 = camera inside cloud layer)
  // Real cut / first frame: every texel traced; average with the 3x3 traced
  // neighbourhood so no texel ever receives a single raw jittered sample.
  if (reset) {
    let mean0 = nbStats(tracedLattice(px, cell, lim), lim).mean;
    textureStore(outCol, px, mix(mean0, textureLoad(curCol, px, 0), 0.5));
    textureStore(outZ, px, vec4f(zCurPx, rayLim, 1.0, entryKm));
    return;
  }
  let nearGeom = rayLim < NEAR_NO_ACCUM_KM;
  let pzRaw = textureLoad(prevZ, px, 0).x;
  let r = reprojectUv(px, pzRaw);
  // Static camera: read history at the SAME texel (zero resample blur).
  let qPrev = select(vec2i(round(r.xy * small - vec2f(0.5))), px, staticCam);
  let prevZpx = textureLoad(prevZ, qPrev, 0);
  let hidden = veil(textureLoad(prevCol, qPrev, 0).a, prevZpx.x, min(prevZpx.y, rayLim)) > 0.5;
  let canHistory = r.z > 0.5 && (hidden || (!nearGeom && classOk(qPrev, rayLim)));
  var histCol: vec4f;
  if (staticCam) { histCol = textureLoad(prevCol, qPrev, 0); }
  else { histCol = sampleCatmull(prevCol, r.xy, small, lim); }
  let histZ = prevZpx.x;
  let n = prevZpx.z;
  if (mode == 2) {
    // Skip frame: pure history fetch, count unchanged.
    if (canHistory) {
      textureStore(outCol, px, histCol);
      textureStore(outZ, px, vec4f(histZ, rayLim, n, entryKm));
    } else {
      textureStore(outCol, px, textureLoad(prevCol, px, 0));
      textureStore(outZ, px, vec4f(pzRaw, rayLim, 0.0, entryKm));
    }
    return;
  }
  var st: NbStats;
  if (moving) { st = nbChecker(px, checkerOn, lim); } else { st = nbStats(tracedLattice(px, cell, lim), lim); }
  if (canHistory) {
    let k = select(CLIP_K, MOVE_CLIP_K, moving);
    let lo = st.mean - k * st.sigma;
    let hi = st.mean + k * st.sigma;
    let hc = clamp(histCol, lo, hi);
    let hzc = clamp(histZ, st.zmin, st.zmax);
    // Per-texel running-average blend: 1/(n+1) down to the 0.1 floor.
    let a = select(0.0, max(1.0 / (n + 1.0), select(ACCUM_ALPHA, MOVE_ALPHA, moving)), traced);
    let nOut = select(n, min(n + 1.0, 1000.0), traced);
    // an untraced texel of a moving view follows its traced neighbours instead of waiting a frame
    let lag = moving && !traced;
    textureStore(outCol, px, mix(hc, select(textureLoad(curCol, px, 0), st.mean, lag), select(a, 0.5 * MOVE_ALPHA, lag)));
    textureStore(outZ, px, vec4f(mix(hzc, zCurPx, a), rayLim, nOut, entryKm));
  } else {
    // A2(c): never output a single raw jittered sample. Only geometry that is
    // OUTSIDE the cloud layer and nearer than the cloud entry gets no cloud
    // (leaves stay crisp); inside the deck, terrain stays fogged like baseline.
    let nOut = select(0.0, 1.0, traced);
    if (rayLim < 1e8 && entryKm > 0.001 && rayLim < entryKm) {
      textureStore(outCol, px, vec4f(0.0, 0.0, 0.0, 1.0));
    } else {
      textureStore(outCol, px, st.mean);
    }
    textureStore(outZ, px, vec4f(st.zmean, rayLim, nOut, entryKm));
  }
}
