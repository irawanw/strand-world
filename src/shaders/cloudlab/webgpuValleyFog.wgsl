// webgpuValleyFog.wgsl - the air of a famous place, all of it marched volume: fog in a basin, steam over a vent, soft high cloud.
// Purpose: fog fills the basin from wall to wall; land rises out of it, and who flies down sinks into it little by little.
// Inputs: uApply.fogA (mean top y m, half relief m, extinction 1/m, drift s), uApply.fogB (centre x, z and half side m of
//   shoreMap, share of the fog now); uApply.smokeA (vent x, y, z, height m; 0 = none), uApply.smokeB (how far the top leans
//   x, z, radius at the vent m, extinction); uApply.high (share of the sky, direction x, z it thins out towards, base y m);
//   fogMap (tiling noise, r = swell, g = streaks), shoreMap (distance to the basin's outline, SHORE_M a unit, 0.5 = on it),
//   cellMap (the clouds' own 3D noise); uTrace.direct/sky (the same light the clouds get).
// Outputs: valleyFog, ventSmoke, highCloud, airOver (smoke over fog over the land) -> premultiplied light and transmittance.
// Invariants: what is inside the fog depends on where it is, never on where the eye is: no seam on the way in.
//   Nothing is read for a ray that stays above it or when there is none.
// How to change safely: shares and sizes belong to the place (config/placeScenes.ts); SHORE_M is valleyFog.ts SHORE_M.
@group(0) @binding(14) var fogMap: texture_2d<f32>;
@group(0) @binding(15) var fogSamp: sampler;
@group(0) @binding(16) var shoreMap: texture_2d<f32>;
@group(0) @binding(17) var cellMap: texture_3d<f32>;
@group(0) @binding(18) var cellSamp: sampler;
const FOG_STEPS: i32 = 28;
const SHORE_M: f32 = 1600.0;
// metres over which the top fades out, how far under it the fog is thickest, and how deep the ground mist lies
const FOG_SOFT: f32 = 120.0;
const FOG_MIST: f32 = 0.15;

// Sky light inside a white cloud: bounced so often that some of its blue is gone.
fn fogFill() -> vec3f {
  return mix(vec3f(dot(uTrace.sky.rgb, vec3f(0.2126, 0.7152, 0.0722))), uTrace.sky.rgb, 0.8);
}

// Height of the fog's top at a point: swell and streaks that drift; it dives at the basin's outline.
fn fogTop(p: vec2f) -> f32 {
  let drift = uApply.fogA.w * vec2f(1.1, 0.5);
  let wide = textureSampleLevel(fogMap, fogSamp, (p + drift) / vec2f(7800.0, 5200.0), 0.0).r;
  let fine = textureSampleLevel(fogMap, fogSamp, (p + drift * 1.7) / vec2f(2900.0, 1100.0), 0.0).g;
  let uv = clamp((p - uApply.fogB.xy) / (2.0 * uApply.fogB.z) + 0.5, vec2f(0.0), vec2f(1.0));
  let edge = (textureSampleLevel(shoreMap, fogSamp, uv, 0.0).r - 0.5) * SHORE_M + (wide - 0.5) * 360.0;
  return uApply.fogA.x + uApply.fogA.y * ((wide - 0.5) * 2.4 + (fine - 0.5) * 1.1) - 1.2 * max(edge + 120.0, 0.0);
}

// Density 0..1 at `deep` metres under the top: a soft skin, thickest a little below it, thin mist near the ground.
fn fogDense(deep: f32) -> f32 {
  return smoothstep(-0.5 * FOG_SOFT, 0.5 * FOG_SOFT, deep) * mix(1.0, FOG_MIST, smoothstep(45.0, 115.0, deep));
}

fn valleyFog(eye: vec3f, rd: vec3f, dist: f32) -> vec4f {
  let none = vec4f(0.0, 0.0, 0.0, 1.0);
  let share = uApply.fogB.w;
  let roof = uApply.fogA.x + uApply.fogA.y * 1.8 + 0.5 * FOG_SOFT + 30.0;
  let low = uApply.fogA.x - 170.0;
  if (share <= 0.0 || (eye.y > roof && rd.y >= 0.0)) { return none; }
  // the way through the slab the fog lies in, and through the ring round its basin
  let ry = select(min(rd.y, -1e-4), max(rd.y, 1e-4), rd.y >= 0.0);
  let y0 = (low - eye.y) / ry;
  let y1 = (roof - eye.y) / ry;
  let flat = max(dot(rd.xz, rd.xz), 1e-8);
  let off = eye.xz - uApply.fogB.xy;
  let mid = -dot(off, rd.xz) / flat;
  let half2 = mid * mid - (dot(off, off) - uApply.fogB.z * uApply.fogB.z) / flat;
  if (half2 <= 0.0) { return none; }
  let first = max(max(min(y0, y1), mid - sqrt(half2)), 0.0);
  let span = min(min(max(y0, y1), mid + sqrt(half2)), dist) - first;
  if (span <= 0.0) { return none; }
  let sun = normalize(uApply.sunDir.xyz);
  let glow = 0.55 + 0.9 * pow(max(dot(rd, sun), 0.0), 6.0);
  let toSun = normalize(sun.xz + vec2f(1e-5, 0.0));
  let fill = fogFill() * 0.6;
  // short steps near an eye that stands in it, even ones for a look from above
  let bend = mix(2.2, 1.0, smoothstep(0.0, 500.0, first));
  let lift = uApply.fogA.w * vec3f(1.1, 0.25, 0.5);
  var T = 1.0;
  var light = vec3f(0.0);
  var last = 0.0;
  var lastD = -1.0;
  for (var i = 0; i <= FOG_STEPS; i += 1) {
    let t = span * pow(f32(i) / f32(FOG_STEPS), bend);
    let p = eye + rd * (first + t);
    let top = fogTop(p.xz);
    var dens = 0.0;
    var deep = top - p.y;
    if (deep > -1.3 * FOG_SOFT) {
      let billow = textureSampleLevel(cellMap, cellSamp, (p + lift) * vec3f(0.00105, 0.0026, 0.00105), 0.0).r - 0.5;
      deep += billow * 95.0;
      dens = fogDense(deep);
    }
    if (lastD >= 0.0 && dens + lastD > 1e-3) {
      let Ts = exp(-uApply.fogA.z * share * 0.5 * (dens + lastD) * (t - last));
      // a swell between here and the sun shades; so does the fog above
      let rise = fogTop(p.xz + toSun * 130.0) - top;
      let lit = clamp(0.6 - rise / 24.0, 0.02, 1.3) * exp(-max(deep, 0.0) * 0.012 / max(sun.y, 0.25));
      light += T * (1.0 - Ts) * (uTrace.direct.rgb * (lit * glow * 0.52) + fill);
      T *= Ts;
      if (T < 0.015) { T = 0.0; break; }
    }
    last = t;
    lastD = dens;
  }
  return vec4f(light, T);
}

const SMOKE_STEPS: i32 = 60;
// metres of steam that stand for a kilometre of the clouds' cumulus, whose noise it is made of (webgpuVolume.wgsl)
const SMOKE_KM: f32 = 52.0;
fn cells3(p: vec3f) -> vec4f { return textureSampleLevel(cellMap, cellSamp, p, 0.0); }
fn puffs(a: vec4f) -> f32 { return dot(a.gba, vec3f(0.64, 0.265, 0.095)) - 0.485; }

// Density 0..1 of the steam: heads that swell out of a leaning column, climb, and are torn apart on top.
fn smokeDense(p: vec3f, lean: vec3f, fine: bool) -> f32 {
  let h = (p.y - uApply.smokeA.y) / uApply.smokeA.w;
  if (h <= -0.02 || h >= 1.0) { return 0.0; }
  let q = p - uApply.smokeA.xyz - lean * h * h;
  let r = uApply.smokeB.z * (0.42 + 1.05 * h);
  let away = length(q.xz) / r;
  if (away > 1.7) { return 0.0; }
  let k = (q - vec3f(0.0, uApply.fogA.w * 1.5, 0.0)) / SMOKE_KM;
  let m = cells3(k * 0.077);
  let a = cells3(0.147 * k + 0.064 * (m.brg - vec3f(0.5)));
  var d = 0.5 * (1.0 - away) - 0.5 * smoothstep(0.35, 1.0, h) + 0.62 * (m.r - 0.5) + 0.6 * puffs(a) + 0.3 * (a.r - 0.5);
  if (fine) {
    let b = cells3(0.359 * k + 0.046 * (a.rab - vec3f(0.5)));
    let c = cells3(0.782 * k + 0.041 * (b.rga - vec3f(0.5)));
    d += 0.4 * puffs(b) + 0.2 * puffs(c) + 0.2 * (b.r - 0.5);
  }
  return smoothstep(0.0, 0.34, d) * smoothstep(-0.02, 0.07, h) * mix(1.0, 0.35, smoothstep(0.3, 1.0, h));
}

// A column of steam over a vent, lit as the clouds are: sunlight that got through the heads in front, and light that
// bounced about inside them.
fn ventSmoke(eye: vec3f, rd: vec3f, dist: f32) -> vec4f {
  let none = vec4f(0.0, 0.0, 0.0, 1.0);
  let high = uApply.smokeA.w;
  if (high <= 0.0) { return none; }
  let lean = vec3f(uApply.smokeB.x, 0.0, uApply.smokeB.y);
  let middle = uApply.smokeA.xyz + 0.5 * (lean + vec3f(0.0, high, 0.0)) - eye;
  let reach = 0.5 * length(lean + vec3f(0.0, high, 0.0)) + uApply.smokeB.z * 1.6;
  let along = dot(middle, rd);
  let off2 = dot(middle, middle) - along * along;
  if (off2 > reach * reach) { return none; }
  let half = sqrt(reach * reach - off2);
  let a = max(along - half, 0.0);
  let b = min(along + half, dist);
  if (a >= b) { return none; }
  let dt = (b - a) / f32(SMOKE_STEPS);
  let sun = normalize(uApply.sunDir.xyz);
  let mu = dot(rd, sun);
  let beam = 0.34 + 0.75 * pow(max(mu, 0.0), 5.0);
  let sigma = uApply.smokeB.w;
  var T = 1.0;
  var light = vec3f(0.0);
  for (var i = 0; i < SMOKE_STEPS; i += 1) {
    let p = eye + rd * (a + (f32(i) + 0.5) * dt);
    let dens = smokeDense(p, lean, true);
    if (dens <= 0.002) { continue; }
    let tau = sigma * (16.0 * smokeDense(p + sun * 9.0, lean, true) + 38.0 * smokeDense(p + sun * 36.0, lean, false)
      + 70.0 * smokeDense(p + sun * 92.0, lean, false));
    let Ts = exp(-sigma * dens * dt);
    let lit = beam * exp(-tau) + 0.2 * exp(-0.35 * tau) + 0.08 * exp(-0.08 * tau);
    light += T * (1.0 - Ts) * (uTrace.direct.rgb * lit * 0.8 + fogFill() * mix(0.34, 0.6, exp(-0.4 * tau)));
    T *= Ts;
    if (T < 0.015) { T = 0.0; break; }
  }
  return vec4f(light, T);
}

const HIGH_STEPS: i32 = 14;
const HIGH_THICK: f32 = 1500.0;
// Soft high cloud: a thin deck of the clouds' own 3D noise, marched and shaded towards the sun.
fn highDense(p: vec3f, h: f32, cover: f32, fine: bool) -> f32 {
  let q = (p + uApply.fogA.w * vec3f(4.0, 0.0, 2.0)) * vec3f(0.00007, 0.00011, 0.000115);
  var n = textureSampleLevel(cellMap, cellSamp, q, 0.0).r - 0.5;
  if (fine) {
    n += 0.5 * (textureSampleLevel(cellMap, cellSamp, q * 2.9 + 0.31, 0.0).r - 0.5)
      + 0.26 * (textureSampleLevel(cellMap, cellSamp, q * 7.7 + 0.13, 0.0).r - 0.5);
  }
  let round = smoothstep(0.0, 0.3, h) * (1.0 - smoothstep(0.35, 1.0, h));
  return smoothstep(0.0, 0.5, cover + 0.95 * n - 0.55 * (1.0 - round));
}

fn highCloud(eye: vec3f, rd: vec3f) -> vec4f {
  let none = vec4f(0.0, 0.0, 0.0, 1.0);
  let base = uApply.high.w;
  if (uApply.high.x <= 0.0 || rd.y <= 0.035 || eye.y >= base) { return none; }
  let side = dot(normalize(rd.xz + vec2f(1e-5, 0.0)), uApply.high.yz);
  let seen = smoothstep(0.035, 0.16, rd.y);
  let sun = normalize(uApply.sunDir.xyz);
  let glow = 0.3 + 0.55 * pow(max(dot(rd, sun), 0.0), 8.0);
  let first = (base - eye.y) / rd.y;
  let dt = HIGH_THICK / f32(HIGH_STEPS) / rd.y;
  var T = 1.0;
  var light = vec3f(0.0);
  for (var i = 0; i < HIGH_STEPS; i += 1) {
    let h = (f32(i) + 0.5) / f32(HIGH_STEPS);
    let p = eye + rd * (first + (f32(i) + 0.5) * dt);
    let sheet = textureSampleLevel(fogMap, fogSamp, p.xz / vec2f(61000.0, 43000.0) + 0.31, 0.0).r;
    let cover = uApply.high.x * 0.62 + 1.5 * (sheet - 0.5) - 0.42 * side - 0.2;
    if (cover < -0.5) { continue; }
    let dens = highDense(p, h, cover, true);
    if (dens <= 0.003) { continue; }
    let up = highDense(p + sun * 420.0, min(h + 420.0 * sun.y / HIGH_THICK, 1.0), cover, false);
    let Ts = exp(-0.00042 * dens * min(dt, 420.0) * seen);
    light += T * (1.0 - Ts) * (uTrace.direct.rgb * glow * mix(1.0, 0.35, up) + fogFill() * 0.8);
    T *= Ts;
  }
  return vec4f(light, T);
}

// Steam stands in the fog: some of the fog lies in front of it, the rest behind.
fn airOver(behind: vec4f, eye: vec3f, rd: vec3f, dist: f32) -> vec4f {
  let fog = valleyFog(eye, rd, dist);
  let smoke = ventSmoke(eye, rd, dist);
  let past = behind.rgb * fog.a;
  if (smoke.a > 0.999) { return vec4f(fog.rgb + past, behind.a * fog.a); }
  let front = valleyFog(eye, rd, min(dist, max(dot(uApply.smokeA.xyz - eye, rd), 0.0)));
  return vec4f(front.rgb + front.a * smoke.rgb + smoke.a * (max(fog.rgb - front.rgb, vec3f(0.0)) + past), behind.a * fog.a * smoke.a);
}
