// webgpuLayer.wgsl - Cloud Lab equirect sky-layer trace in WGSL compute.
// Ported from Cloud Lab layer.glsl / engine/trace.glsl (MIT, (c) 2026 Lovis Odin).
// Module pieces: webgpuCommon + webgpuVolume + webgpuTraceBind + webgpuSky + this file
// (+ webgpuLayerMain.wgsl for the map pass, + webgpuScreen.wgsl for the screen pass).
// Output: rgba16float upper-hemisphere map, rgb premultiplied radiance, a transmittance.

// A deck drifts as one body: the shear between its base and its top, and every other
// term, stays bounded in time and does not depend on the distance to the world origin.
fn advect(pIn: vec3f) -> vec3f {
  var p = pIn;
  let h = coord(p).y;
  let t = uTrace.timing.x * 0.018;
  if (blanket()) { p.x -= uTrace.flow.x * 0.56 * t; }
  var q = p;
  let kind = i32(uCommon.coeff.z);
  q.x -= uTrace.flow.x * sin(t) * 0.84 * (0.1 + h * h);
  var spinCoef = 0.23;
  if (kind == 6) { spinCoef = 0.74; }
  var spin = uTrace.flow.z * spinCoef * sin(t * 0.86) * (0.4 + 0.7 * h);
  if (kind == 6) { spin += 0.074 * sin(0.007 * uTrace.timing.x + p.y * 0.25); }
  if (blanket()) { spin = 0.0; }
  let cs = cos(spin);
  let sn = sin(spin);
  let qx = q.x;
  let qz = q.z;
  q.x = cs * qx + sn * qz;
  q.z = -sn * qx + cs * qz;
  let w = noise3(q * 0.126 + uTrace.timing.x * vec3f(-0.0011, -0.00053, 0.00034));
  let billow = sin(t * 1.27 + 0.54 * q.x + 0.75 * q.z) - sin(0.54 * q.x + 0.75 * q.z);
  var layer = 1.0;
  if (kind == 3) { layer = 0.33; }
  if (kind == 4) { layer = -0.52; }
  q.y -= layer * uTrace.flow.y *
    (0.22 * sin(t * 1.67) * (0.5 + w.r) + 0.142 * billow) * sstep(0.05, 0.52, h);
  q += textureStrength() * (0.174 + 0.21 * uTrace.flow.z * sin(0.68 * t)) * (w.rgb - vec3f(0.5));
  q.x += 0.09 * sin(0.017 * uTrace.timing.x + 0.8 * p.y);
  if (blanket()) { q.y += 0.34 * sin(q.x * 0.43 + q.z * 0.13 + uTrace.timing.x * 0.002); }
  let edge = abs(coord(p) - vec3f(0.5));
  let hardWall = max(max(edge.x, edge.y), edge.z);
  let wall = select(hardWall, edge.y, blanket());
  return mix(q, p, sstep(0.396, 0.499, wall));
}

// Schneider & Vos 2015, "The Real-time Volumetric Cloudscapes of Horizon Zero
// Dawn", sec. "Detail noise": a tiling 3D Worley fBm (32^3, period 0.24 km =
// 7.5 m texels, 2 octaves R/G) erodes ONLY near cloud edges via
// remap(base, detail*k, 1, 0, 1), with the low/high-density invert (wispy on
// low density, billowy on high) so cores stay and edges get cauliflower.
// Detail is centred around 0 to preserve mean coverage (within +-5 % of A2).
// advP = advect(p), so detail wind-advects with the same field; k fades out
// with ray distance (full < 3 km, 0 > 12 km) so far clouds stay cheap.
fn boundary(pIn: vec3f, d: f32, fine: bool, advP: vec3f, tKm: f32) -> f32 {
  var p = pIn;
  let kind = i32(uCommon.coeff.z);
  let erosion = uCommon.coeff.y;
  let scroll = uTrace.timing.x * vec3f(-0.0031, -0.0018, 0.00048);
  if (kind == 2) {
    p.y -= 0.24 * sin(0.75 * p.x + 0.48 * p.z + uCommon.offset.z * 4.0) +
      0.13 * p.x - 0.019 * p.x * p.x;
    p *= vec3f(0.082, 1.73, 0.62);
  }
  let a = noise3(p * 1.48 + scroll);
  let b = noise3(p * 3.84 + 0.047 * (a.brg - vec3f(0.5)) + scroll * 1.72);
  var ripple = 0.207 * cell(a) + 0.101 * (a.r - 0.5) + 0.096 * cell(b);
  if (fine) {
    let c = noise3(p * 9.5 + 0.052 * (b.rab - vec3f(0.5)) + scroll * 2.96);
    ripple += 0.052 * cell(c) + 0.029 * (c.r - 0.5);
  }
  let base = d + erosion * ripple * textureStrength();
  // A3 FIX: fetch detail at a FIXED world position (only slow linear wind
  // translation, no per-frame advect warp) so the detail does not jitter every
  // frame and temporal accumulation can stay short (ACCUM_ALPHA >= 0.015).
  let detP = pIn + uTrace.timing.x * vec3f(-0.004, -0.001, 0.0006);
  let twoOct = textureSampleLevel(detailTex, detailSamp, detP * 4.1667, 0.0);
  var w = twoOct.r * 0.62 + twoOct.g * 0.38; // 2-octave Worley fBm
  let highD = sat(base * 2.6);
  // a cloud within reach shows finer curls: the same noise four times smaller, gone at 1.5 km
  let close = 1.0 - sstep(0.5, 1.45, tKm);
  if (close > 0.0 && abs(base - 0.08) < 0.08) {
    let f = textureSampleLevel(detailTex, detailSamp, detP.yzx * 17.3, 0.0);
    w = mix(w, 0.55 * w + 0.45 * (f.r * 0.62 + f.g * 0.38), close);
  }
  let detailEroded = mix(1.0 - w, w, highD); // Schneider low/high-density invert
  // Edge-only mask: zero outside the thin density rim, so macro silhouette
  // and coverage match A2 (IoU >= 0.90 at 1/8 res).
  let edgeMask = sstep(0.0, 0.03, base) * (1.0 - sstep(0.06, 0.16, base));
  let k = (0.07 + 0.05 * close) * (1.0 - sstep(3.0, 12.0, tKm));
  let er = (detailEroded - 0.5) * k * edgeMask;
  return (base - er) / max(0.1, 1.0 - er); // remap(base, er, 1, 0, 1)
}

// Dual-lobe HG phase (Hillaire 2016 sec. 5): 0.7 forward g=0.8 silver lining,
// 0.3 back g=-0.3 for cloud-edge rim light.
fn dualHG(mu: f32, g: f32) -> f32 {
  return 0.7 * forwardPhase(mu, 0.65 * g) + 0.3 * forwardPhase(mu, -0.3 * g);
}

// Hillaire 2016 multiple-scattering octaves / Wrenninge 2013 multi-scatter:
// sum_i a^i exp(-b^i tau) phase(c^i g) with a=b=c=0.5.
fn multiScatter(mu: f32, tau: f32) -> f32 {
  var s = 0.0;
  var a = 1.0; var b = 1.0; var c = 1.0;
  for (var i = 0; i < 3; i += 1) {
    s += a * exp(-b * tau) * dualHG(mu, c);
    a *= 0.5; b *= 0.5; c *= 0.5;
  }
  return s;
}

fn scatter(p: vec3f, mu: f32, k: f32, phase: f32) -> vec3f {
  let uv = coord(p);
  let dir = uCommon.sun.xyz / uCommon.span.xyz;
  let nearP = p + 0.035 * uCommon.sun.xyz;
  var d = textureSampleLevel(fieldTex, fieldSamp, coord(nearP), 0.0).r - 0.5;
  if (uTrace.timing.w > 0.5 && abs(d) < 0.28) {
    d = boundary(nearP, d, false, advect(nearP), 1.5);
  }
  let k1 = mask(d);
  let k2 = textureSampleLevel(fieldTex, fieldSamp, uv + 0.128 * dir, 0.0).g;
  let cache = textureSampleLevel(lightTex, lightSamp, uv + 0.205 * dir, 0.0);
  let tau = (0.014 * k + 0.063 * k1 + 0.128 * k2) * uCommon.coeff.x +
    (1.0 / max(0.022, cache.r) - 1.0) / 0.24;
  let h = sat((p.y + 0.22) / (uCommon.origin.y * 2.2));
  let aperture = textureSampleLevel(lightTex, lightSamp, uv, 0.0);
  let openSky = aperture.g;
  // Beer-Powder (Schneider & Vos 2015): E = exp(-tau) * (1 - exp(-2 tau)),
  // blended by view-sun angle so thin edges are darker and sunlit tops stay bright.
  let powder = mix(1.0, 1.0 - exp(-2.0 * tau), 0.25 * sstep(-0.3, 0.8, mu));
  let beam = phase * exp(-tau) * powder;
  // Normalised so low-tau (thin cloud) energy matches A2 (~0.75 at tau=0):
  // multi-scatter ADDS light to thick cloud, never darkens thin cloud
  // (Hillaire 2016 sec. 5; Wrenninge 2013).
  let multiple = 0.55 * multiScatter(mu, tau) + 0.08 * exp(-0.05 * tau);
  let local = textureSampleLevel(lightTex, lightSamp, uv, 2.0);
  let wide = textureSampleLevel(lightTex, lightSamp, uv + UP * 0.042, 3.6);
  let indirect = local.b * 0.31 + wide.b * 0.52;
  // Height-gradient ambient (Hillaire 2016): dark cloud base, bright sunlit top.
  // Height gradient only where optical depth is high; thin cloud keeps full
  // ambient so small puffs stay bright white instead of a grey veil.
  let heightAmbient = mix(1.0, mix(0.70, 1.12, sat(coord(p).y)), sat(tau * 0.7));
  var fill = (uTrace.sky.xyz * (0.038 + 0.095 * h + (0.16 + 0.34 * h) * openSky) +
    uTrace.bounce.xyz * (0.245 + 0.19 * (1.0 - h))) * heightAmbient;
  let kind = i32(uCommon.coeff.z);
  var baseLight = 0.24;
  if (kind == 4) { baseLight = 1.06; } else if (kind == 6) { baseLight = 0.73; }
  fill += aperture.a * baseLight *
    (uTrace.bounce.xyz * 0.76 + uTrace.direct.xyz * 0.041 + uTrace.sky.xyz * 0.092);
  let reflected = uTrace.direct.xyz * (multiple + indirect) + fill;
  let back = sstep(0.03, 0.91, -mu);
  let relief = mix(0.42, 1.0, openSky);
  let shoulder = mix(1.0, 0.49 * relief + 0.06, back);
  return (uTrace.direct.xyz * beam + uTrace.timing.y * reflected) * shoulder;
}

fn intersect(p: vec3f, rd: vec3f) -> vec2f {
  let sx = select(-1.0, 1.0, rd.x >= 0.0);
  let sy = select(-1.0, 1.0, rd.y >= 0.0);
  let sz = select(-1.0, 1.0, rd.z >= 0.0);
  let r = vec3f(sx, sy, sz) / max(abs(rd), vec3f(1e-6));
  var box = uCommon.span.xyz;
  var mid = uCommon.origin.xyz;
  // A deck has no rim: its box goes where the eye goes.
  if (blanket()) { box.x = 140.0; box.z = 140.0; mid.x = p.x; mid.z = p.z; }
  let a = (mid - 0.5 * box - p) * r;
  let b = (mid + 0.5 * box - p) * r;
  let lo = min(a, b);
  let hi = max(a, b);
  return vec2f(max(0.0, max(lo.x, max(lo.y, lo.z))),
    min(hi.x, min(hi.y, hi.z)));
}

struct IntegrateOut {
  col: vec4f,
  first: f32,
};

// tMaxKm: ray length limit in km (geometry hit distance for the screen pass,
// 1e9 for the map pass so the map output stays byte-identical). boundY and
// the fog travel limit both stop at tMaxKm; when tMaxKm < 1e8 (screen rays)
// the final step is shortened to end exactly at boundY, sampled at midpoint.
fn integrate(rd: vec3f, mu: f32, jitter: f32, air: vec3f, tMaxKm: f32) -> IntegrateOut {
  let bounds = intersect(uTrace.eye.xyz, rd);
  if (bounds.x >= bounds.y) { return IntegrateOut(vec4f(0.0, 0.0, 0.0, 1.0), 0.0); }
  var limit = max(length(uCommon.origin.xyz - uTrace.eye.xyz) +
    0.54 * length(uCommon.span.xyz), 1.0);
  var boundY = bounds.y;
  if (blanket()) {
    limit = 42.0;
    boundY = min(boundY, limit);
  }
  boundY = min(boundY, tMaxKm);
  limit = min(limit, tMaxKm);
  let phase = 0.22 + 0.335 * forwardPhase(mu, 0.64) +
    0.043 * forwardPhase(mu, 0.89) + 0.13 * forwardPhase(mu, -0.28);
  var T = 1.0;
  var sum = vec3f(0.0);
  var t = bounds.x;
  let quality = uTrace.timing.w;
  var stepSize = 0.062;
  if (quality > 1.5) { stepSize = 0.023; } else if (quality > 0.5) { stepSize = 0.045; }
  // Screen rays stop at a geometry hit (tMaxKm < 1e8) and integrate the final
  // FRACTIONAL step (dt = boundY - t, density sampled at its midpoint): a full
  // step past the hit would quantise the cloud/fog thickness to whole steps,
  // drawing wavy depth-contour bands over the terrain. The map passes
  // tMaxKm = 1e9 so its output stays byte-identical.
  let geomLimited = tMaxKm < 1e8;
  var first = 0.0;
  for (var i = 0; i < 1024; i += 1) {
    if (t >= boundY || T < 0.004) { break; }
    var ds = stepSize * (0.55 + 0.45 * sstep(0.0, 0.72, t) + 0.04 * t);
    if (blanket()) { ds += max(0.0, t - 6.0) * 0.019; }
    var sampleT = t + jitter * ds;
    if (geomLimited && t + ds > boundY) {
      ds = boundY - t;
      sampleT = t + 0.5 * ds;
    }
    let p = advect(uTrace.eye.xyz + sampleT * rd);
    var d = textureSampleLevel(fieldTex, fieldSamp, coord(p), 0.0).r - 0.5;
    let skirt = 0.15 * textureStrength() * min(1.48, uCommon.coeff.y * 0.74);
    if (d < -skirt - 0.016) {
      // Far below the cloud threshold: stride farther through clear air.
      let clear = sstep(0.16, 0.42, -d - skirt);
      t += ds * (1.0 + 2.0 * clear);
      continue;
    }
    if (d < 0.39) { d = boundary(p, d, quality > 0.5, p, t); }
    let k = mask(d);
    if (k > 0.0002) {
      var light = scatter(p, mu, k, phase);
      var local = k;
      if (t < 1.4) {
        let eddy = noise3(p * 0.93 - uTrace.timing.x * 0.001);
        let wet = sstep(0.12, 0.84, 0.62 * eddy.r + 0.38 * eddy.b);
        let nearFade = sstep(0.16, 1.4, t);
        local *= mix(0.024 + 0.14 * wet, 1.0, nearFade);
        light *= mix(0.54 + wet * 0.87, 1.0, nearFade);
      }
      let w = T * (1.0 - exp(-local * uCommon.coeff.x * ds));
      first += w * t;
      sum += w * light;
      T -= w;
    }
    t += ds;
  }
  T *= sstep(0.004, 0.008, T);
  let travel = first + T * limit;
  var fog = 1.0 - exp(-0.0062 * uTrace.timing.z * travel);
  if (blanket()) { fog = 1.0 - (1.0 - fog) * (1.0 - sstep(7.0, 38.0, travel)); }
  let cloud = mix(sum, air * (1.0 - T), fog);
  return IntegrateOut(vec4f(cloud, T), first);
}
