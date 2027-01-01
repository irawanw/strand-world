// webgpuApply.wgsl - full-res depth-aware upsample of the half-res cloud result (C2 + A2 FIX3).
// Purpose: one invocation per FULL-res pixel. Exact A2 branch rule:
//  (a) f = fraction of the 4 MSAA samples that are sky (0..1);
//  (b) skyCloud = sky-class (rayLim = 1e9) bilinear of the 2x2 half-res set if
//      any exist, else the equirect Cloud Lab map in this pixel's view dir;
//  (c) geomCloud = vec4(0,0,0,1) when the camera is outside the cloud layer
//      (entry > 0) and viewZ < entryKm of the nearest neighbour (leaves are
//      never cloud-covered), else the bilateral fog path;
//  (d) outFull = skyCloud for SKY samples, outGeom = geomCloud for geometry samples
//      (cloudScreenApply.ts depth-tests one quad each). Nothing else adds cloud to a geometry
//      sample. ?cloudDbg=path colours each pixel by its branch (debug only).
// Inputs: uApply (0: res vec4, cam vec4 [near, far, debugPath, 0], camWorld vec4,
// sunDir vec4, invViewProj mat4); sceneDepth (1, multisampled); cloudCol (2, half-res final
// rgba16float); rayLim (3, half-res linear view depth km, 1e9 for sky);
// outFull (4, full-res storage rgba16float, row 0 = top); halfZ (5, recon outZ
// rgba32float: x = cloud z km, y = rayLim km, w = cloud entry km);
// cloudMap (6) + mapSamp (7): equirect Cloud Lab map (U.uCloudLabTex);
// edgeFull (8) + edgeMask (9): A4 full-res edge rays.
// Invariants: rayLim is a VIEW depth compared to viewZFromDepth(d,near,far)/1000;
// neighbour order 00,10,01,11 with bilinear weights (1-wx)(1-wy) etc.
// haze (11 = uTrace, sky params for skyRadiance): geometry samples get aerial perspective
// (e) folded into outGeom as premultiplied (rgb*T + inscatter, a*T).
// How to change safely: keep the 10 % bilateral tolerance and cloudLabUV()
// mapping in sync with lib/clouds.glsl and cloudShadowTsl.ts.

struct Apply {
  res: vec4f,        // fullW, fullH, halfW, halfH
  cam: vec4f,        // near m, far m, debugPath, 0
  camWorld: vec4f,   // world eye xyz, 0
  sunDir: vec4f,     // astronomical sun direction xyz, 0
  invViewProj: mat4x4f, // clip -> world metres from the eye
  haze: vec4f,       // sigma0 1/m (0 = off), heightM, baseY m, 0 (config/haze.ts)
  fogA: vec4f, fogB: vec4f, smokeA: vec4f, smokeB: vec4f, high: vec4f, // webgpuValleyFog.wgsl
};

@group(0) @binding(0) var<uniform> uApply: Apply;
@group(0) @binding(1) var sceneDepth: texture_depth_multisampled_2d;
@group(0) @binding(2) var cloudCol: texture_2d<f32>;
@group(0) @binding(3) var rayLim: texture_2d<f32>;
@group(0) @binding(4) var outFull: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var halfZ: texture_2d<f32>;
@group(0) @binding(6) var cloudMap: texture_2d<f32>;
@group(0) @binding(7) var mapSamp: sampler;
@group(0) @binding(8) var edgeFull: texture_2d<f32>;
@group(0) @binding(9) var edgeMask: texture_2d<f32>;
// Geometry-sample cloud (fog path / none). outFull carries the SKY-sample cloud: the
// blend quads are depth-tested per MSAA sample (cloudScreenApply.ts), so a pixel half
// leaf, half sky gets each value on its own samples instead of one mixed value.
@group(0) @binding(10) var outGeom: texture_storage_2d<rgba16float, write>;
@group(0) @binding(13) var hazeRing: texture_2d<f32>; // `ring` output, RING_W x 1

// Haze from the base up to height h (in scale heights); below the base the air is as thick as at it.
fn hazeSum(h: f32) -> f32 { return select(1.0 - exp(-h), h, h < 0.0); }

// (e) Aerial perspective on a geometry sample: Beer-Lambert through an exponential height
// profile sigma(y) = sigma0 exp(-(y - baseY)/H); colour = horizonAir() (sky + cloud as drawn).
// Returns (inscatter rgb, transmittance).
fn hazeAt(px: vec2i, fw: i32, fh: i32, d: f32) -> vec4f {
  let sigma0 = uApply.haze.x;
  if (sigma0 <= 0.0 || d >= SKY_D) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let ndc = vec4f((vec2f(f32(px.x), f32(px.y)) + 0.5) /
    vec2f(f32(fw), f32(fh)) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), d, 1.0);
  let wp = uApply.invViewProj * ndc;
  let eye = uApply.camWorld.xyz;
  let seg = wp.xyz / wp.w;
  let dist = length(seg);
  let H = max(uApply.haze.y, 1.0);
  let ya = (eye.y - uApply.haze.z) / H;
  let dy = seg.y / H;
  var prof = exp(-max(ya, 0.0));
  if (abs(dy) > 1e-3) { prof = (hazeSum(ya + dy) - hazeSum(ya)) / dy; }
  let T = exp(-sigma0 * dist * prof);
  let rd = seg / max(dist, 1e-3);
  // near haze takes the light of the whole horizon, far land the sky right behind it
  let air = mix(horizonAir(rd), skyAir(rd, normalize(uApply.sunDir.xyz)), smoothstep(0.25, 0.7, dist / uApply.cam.y));
  return vec4f(air * (1.0 - T), T);
}

// The colour the world dissolves into: the SKY AS DRAWN (dome + traced cloud map) just above
// the horizon in this azimuth, from the horizon ring (`ring` entry below, once per frame).
// Light scattered into a near-horizontal ground path is horizon light, so a hill seen 15 deg
// up must not take the deep blue of the sky at 15 deg (that made ground haze a separate blue
// band under white cloud, 12-28).
fn horizonAir(rd: vec3f) -> vec3f {
  let u = atan2(rd.x, rd.z) * 0.15915494309189535 + 0.5;
  return textureSampleLevel(hazeRing, mapSamp, vec2f(u, 0.5), 0.0).rgb;
}

// The cloud in front stays as the sky's clouds are (they carry their own air); what lies behind it
// is hazed, and by the share `end` it has become the sky this very ray would show without it.
fn behindCloud(c: vec4f, hz: vec4f, end: f32, rd: vec3f) -> vec4f {
  let air = skyAir(rd, normalize(uApply.sunDir.xyz));
  return vec4f(c.rgb + c.a * mix(hz.rgb, air, end), c.a * hz.w * (1.0 - end));
}

// Horizon ring: RING_W azimuth bins; each bin is a dense Gaussian (sigma 15 deg) over azimuth of
// sky*T + cloud at three elevations just above the horizon. Sparse per-pixel taps of the map
// aliased its fine horizon noise into vertical stripes on hazy hillsides.
const RING_W: i32 = 256;
@group(0) @binding(12) var ringOut: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(64)
fn ring(@builtin(global_invocation_id) gid: vec3u) {
  let bin = i32(gid.x);
  if (bin >= RING_W) { return; }
  let sun = normalize(uApply.sunDir.xyz);
  let az0 = (f32(bin) + 0.5) / f32(RING_W) * 6.283185307179586 - 3.141592653589793;
  var acc = vec3f(0.0);
  var wsum = 0.0;
  for (var e = 0; e < 3; e += 1) {
    let el = 0.017 + f32(e) * 0.035;            // sin of ~1, 3, 5 deg
    let ce = sqrt(1.0 - el * el);
    let v = asin(el) * 0.6366197723675814;
    for (var i = -24; i <= 24; i += 1) {
      let o = f32(i) * 0.0218;                  // 1.25 deg steps, +-30 deg
      let wt = exp(-0.5 * o * o / (0.26 * 0.26));
      var h = vec3f(sin(az0 + o) * ce, el, cos(az0 + o) * ce);
      // keep the sun DISC out of the haze colour (a tree in front of the sun is not a sun)
      if (dot(h, sun) > 0.9995) { h = normalize(h + vec3f(0.0, 0.03, 0.0)); }
      let m = textureSampleLevel(cloudMap, mapSamp, vec2f((az0 + o) * 0.15915494309189535 + 0.5, v), 0.0);
      acc += (skyRadiance(h, sun) * m.a + m.rgb) * wt;
      wsum += wt;
    }
  }
  textureStore(ringOut, vec2i(bin, 0), vec4f(acc / wsum, 1.0));
}

const EDGE_MIX: f32 = 0.65; // A4 full-res edge ray contribution where valid

fn halfAt(t: texture_2d<f32>, p: vec2i, lim: vec2i) -> vec4f {
  return textureLoad(t, clamp(p, vec2i(0), lim), 0);
}

// World view ray of a full-res pixel.
fn viewDir(px: vec2i, fw: i32, fh: i32) -> vec3f {
  let ndc = vec4f((vec2f(f32(px.x), f32(px.y)) + 0.5) /
    vec2f(f32(fw), f32(fh)) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 1.0, 1.0);
  let wf = uApply.invViewProj * ndc;
  return normalize(wf.xyz / wf.w);
}

// Equirect Cloud Lab map lookup; matches cloudLabUV() in lib/clouds.glsl.
fn mapCloud(px: vec2i, fw: i32, fh: i32) -> vec4f {
  let rd = viewDir(px, fw, fh);
  let uv = vec2f(atan2(rd.x, rd.z) * 0.15915494309189535 + 0.5,
    asin(clamp(rd.y, 0.0, 1.0)) * 0.6366197723675814);
  return textureSampleLevel(cloudMap, mapSamp, uv, 0.0);
}

// Only the sun DISC is gated here: the traced colour and transmittance are right everywhere
// else. The disc is ~1e4 x display white, so even 1e-4 of it is a white dot: thick cloud
// (a < 0.1) must close it completely, thin cloud (a > 0.3) keeps a dimmed sun. The full-res
// equirect map may close it further, never open it.
// What the gate takes away is replaced by the sky WITHOUT the disc. The map is swept a few
// rows a frame, so after a climb out of a cloud it still holds that cloud for a second:
// closing the whole 3 deg around the sun with it, and adding nothing, drew a black cap (12-31).
fn sunGate(traced: vec4f, px: vec2i, fw: i32, fh: i32) -> vec4f {
  let rd = viewDir(px, fw, fh);
  let sun = normalize(uApply.sunDir.xyz);
  if (dot(rd, sun) <= 0.9999) { return traced; }
  let m = min(traced.a, mapCloud(px, fw, fh).a);
  let a = m * pow(smoothstep(0.0, 0.3, m), 8.0);
  return vec4f(traced.rgb + skyAir(rd, sun) * (traced.a - a), a);
}

// Leaf gap with no sky-class texel in the 2x2 set: the nearest sky-class
// half-res texels (r <= 3, inverse-square weights) so the gap shows the SAME
// cloud as the sky around the crown. The equirect map is far coarser and often
// blue where the traced cloud is white, so it is the last resort only.
fn gapSkyCloud(i0: vec2i, f: vec2f, lim: vec2i, px: vec2i, fw: i32, fh: i32) -> vec4f {
  var accC = vec4f(0.0);
  var accW = 0.0;
  for (var dy = -2; dy <= 3; dy += 1) {
    for (var dx = -2; dx <= 3; dx += 1) {
      let q = i0 + vec2i(dx, dy);
      if (halfAt(halfZ, q, lim).y >= 1e8) {
        let d = vec2f(f32(q.x), f32(q.y)) - f;
        let wq = 1.0 / (dot(d, d) + 0.25);
        accC += halfAt(cloudCol, q, lim) * wq;
        accW += wq;
      }
    }
  }
  if (accW > 0.0) { return accC / accW; }
  return mapCloud(px, fw, fh);
}

// Whether the 4 x 4 half-res texels round a pixel are all sky: then a cloud's edge can be drawn with the cubic
// filter, which has none of the steps a stretched bilinear edge shows.
fn skyAround(i0: vec2i, lim: vec2i) -> bool {
  for (var k = 0; k < 16; k += 1) {
    if (halfAt(halfZ, i0 + vec2i((k & 3) - 1, (k >> 2) - 1), lim).y < 1e8) { return false; }
  }
  return true;
}

fn crispEdge(soft: vec4f, c: mat4x4f, i0: vec2i, f: vec2f, lim: vec2i) -> vec4f {
  let lo = min(min(c[0], c[1]), min(c[2], c[3]));
  let hi = max(max(c[0], c[1]), max(c[2], c[3]));
  if (hi.a - lo.a <= 0.04 || !skyAround(i0, lim)) { return soft; }
  return clamp(sampleCatmull(cloudCol, (f + 0.5) / uApply.res.zw, uApply.res.zw, lim), lo, hi);
}

// Cloud entry depth of the neighbour nearest in depth, the first of equals.
fn nearestEntry(e: vec4f, entry: vec4f, eMin: f32) -> f32 {
  if (e.x == eMin) { return entry.x; }
  if (e.y == eMin) { return entry.y; }
  return select(entry.w, entry.z, e.z == eMin);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let px = vec2i(i32(gid.x), i32(gid.y));
  let fw = i32(uApply.res.x);
  let fh = i32(uApply.res.y);
  if (px.x >= fw || px.y >= fh) { return; }
  let lim = vec2i(i32(uApply.res.z) - 1, i32(uApply.res.w) - 1);
  let f = (vec2f(f32(px.x), f32(px.y)) + 0.5) * 0.5 - vec2f(0.5);
  let i0 = vec2i(floor(f));
  let w = fract(f);
  let p00 = i0; let p10 = i0 + vec2i(1, 0); let p01 = i0 + vec2i(0, 1); let p11 = i0 + vec2i(1, 1);
  let w00 = (1.0 - w.x) * (1.0 - w.y);
  let w10 = w.x * (1.0 - w.y);
  let w01 = (1.0 - w.x) * w.y;
  let w11 = w.x * w.y;
  let c00 = halfAt(cloudCol, p00, lim);
  let c10 = halfAt(cloudCol, p10, lim);
  let c01 = halfAt(cloudCol, p01, lim);
  let c11 = halfAt(cloudCol, p11, lim);

  // (a) MSAA sky coverage fraction and nearest geometry depth of this pixel.
  var skyN = 0.0;
  var dGeo = 1.0;
  for (var s = 0; s < 4; s += 1) {
    let ds = textureLoad(sceneDepth, px, s);
    if (ds >= SKY_D) { skyN += 1.0; }
    dGeo = min(dGeo, ds);
  }
  let fSky = skyN * 0.25;
  let viewZKm = viewZFromDepth(dGeo, uApply.cam.x, uApply.cam.y) / 1000.0;

  // (b) skyCloud: sky-class bilinear, else equirect map along this view ray.
  let z00 = halfAt(halfZ, p00, lim);
  let z10 = halfAt(halfZ, p10, lim);
  let z01 = halfAt(halfZ, p01, lim);
  let z11 = halfAt(halfZ, p11, lim);
  let s00 = select(veil(c00.a, z00.x, z00.y), 1.0, z00.y >= 1e8);
  let s10 = select(veil(c10.a, z10.x, z10.y), 1.0, z10.y >= 1e8);
  let s01 = select(veil(c01.a, z01.x, z01.y), 1.0, z01.y >= 1e8);
  let s11 = select(veil(c11.a, z11.x, z11.y), 1.0, z11.y >= 1e8);
  let sumS = w00 * s00 + w10 * s10 + w01 * s01 + w11 * s11;
  let skyIsMap = sumS < 1e-6;
  var skyCloud: vec4f;
  if (skyIsMap) {
    skyCloud = gapSkyCloud(i0, f, lim, px, fw, fh);
  } else {
    skyCloud = (c00 * (w00 * s00) + c10 * (w10 * s10) +
      c01 * (w01 * s01) + c11 * (w11 * s11)) / sumS;
    skyCloud = crispEdge(skyCloud, mat4x4f(c00, c10, c01, c11), i0, f, lim);
  }

  // (c) geomCloud: no cloud outside the layer when nearer than cloud entry;
  // otherwise the bilateral fog path (10 % depth tolerance, or a cloud that hides the land anyway).
  let l00 = z00.y; let l10 = z10.y; let l01 = z01.y; let l11 = z11.y;
  let tol = 0.10 * viewZKm;
  var a00 = w00 * select(1.0, veil(c00.a, z00.x, min(l00, viewZKm)), abs(l00 - viewZKm) > tol);
  var a10 = w10 * select(1.0, veil(c10.a, z10.x, min(l10, viewZKm)), abs(l10 - viewZKm) > tol);
  var a01 = w01 * select(1.0, veil(c01.a, z01.x, min(l01, viewZKm)), abs(l01 - viewZKm) > tol);
  var a11 = w11 * select(1.0, veil(c11.a, z11.x, min(l11, viewZKm)), abs(l11 - viewZKm) > tol);
  let e00 = abs(l00 - viewZKm);
  let e10 = abs(l10 - viewZKm);
  let e01 = abs(l01 - viewZKm);
  let e11 = abs(l11 - viewZKm);
  let eMin = min(min(e00, e10), min(e01, e11));
  let entryKm = nearestEntry(vec4f(e00, e10, e01, e11), vec4f(z00.w, z10.w, z01.w, z11.w), eMin);
  let geomNone = entryKm > 0.001 && viewZKm < entryKm;
  var geomIsFog = false;
  var geomCloud: vec4f;
  if (geomNone) {
    geomCloud = vec4f(0.0, 0.0, 0.0, 1.0);
  } else {
    geomIsFog = true;
    if (a00 + a10 + a01 + a11 < 1e-6) {
      a00 = select(0.0, 1.0, e00 == eMin);
      a10 = select(0.0, 1.0, e10 == eMin && e00 != eMin);
      a01 = select(0.0, 1.0, e01 == eMin && e00 != eMin && e10 != eMin);
      a11 = select(0.0, 1.0, e11 == eMin && e00 != eMin && e10 != eMin && e01 != eMin);
    }
    geomCloud = (c00 * a00 + c10 * a10 + c01 * a01 + c11 * a11) / (a00 + a10 + a01 + a11);
  }

  // (d) each MSAA sample takes its own branch (two depth-tested blend quads);
  // optional ?cloudDbg=path branch visualisation.
  if (uApply.cam.z > 0.5) {
    let geomCol = select(vec3f(0.9, 0.2, 0.2), vec3f(0.95, 0.9, 0.1), geomIsFog);
    let dbg = select(geomCol, select(vec3f(0.2, 0.8, 0.2), vec3f(0.2, 0.2, 0.9), skyIsMap), fSky > 0.5);
    textureStore(outFull, px, vec4f(dbg, 1.0));
    textureStore(outGeom, px, vec4f(dbg, 1.0));
    return;
  }
  // A4: full-res edge ray replaces part of the half-res upsample where valid.
  // Only SKY samples take the full-res edge ray: a leaf sample must never
  // receive cloud from the edge pass (outGeom never mixes it in).
  var skyOut = skyCloud;
  if (textureLoad(edgeMask, px, 0).x > 0.5) {
    skyOut = mix(skyOut, textureLoad(edgeFull, px, 0), EDGE_MIX);
  }
  // A3 step 4: the sun disc/glow is gated AFTER the edge mix (the bright disc is an edge
  // itself, and the edge ray's transmittance put a square sun back in a thick cloud).
  let rd = viewDir(px, fw, fh);
  let gated = sunGate(skyOut, px, fw, fh);
  if (fSky > 0.0) {
    let high = highCloud(uApply.camWorld.xyz, rd);
    let sky = vec4f(gated.rgb + gated.a * high.rgb, gated.a * high.a);
    textureStore(outFull, px, airOver(sky, uApply.camWorld.xyz, rd, 1e9));
  } else { textureStore(outFull, px, vec4f(0.0, 0.0, 0.0, 1.0)); }
  let away = viewZKm / max(dot(rd, viewDir(vec2i(fw / 2, fh / 2), fw, fh)), 1e-3);
  let land = behindCloud(geomCloud, hazeAt(px, fw, fh, dGeo), landEnd(away, rd.y, uApply.cam.y), rd);
  textureStore(outGeom, px, airOver(land, uApply.camWorld.xyz, rd, away * 1000.0));
}
