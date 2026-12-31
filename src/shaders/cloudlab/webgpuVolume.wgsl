// webgpuVolume.wgsl - Cloud Lab noise/form sampling and structure() in WGSL.
// Ported from Cloud Lab volume.glsl (MIT, Copyright (c) 2026 Lovis Odin).
// Included after webgpuCommon.wgsl in the field-bake and trace modules.

@group(0) @binding(1) var cellsTex: texture_3d<f32>;
@group(0) @binding(2) var cellsSamp: sampler;
@group(0) @binding(3) var formTex: texture_3d<f32>;
@group(0) @binding(4) var formSamp: sampler;

fn noise3(p: vec3f) -> vec4f {
  return textureSampleLevel(cellsTex, cellsSamp, p + uCommon.offset.xyz, 0.0);
}

fn macroAt(p: vec3f) -> f32 {
  return (textureSampleLevel(formTex, formSamp, coord(p), 0.0).x - 0.5) * 1.68;
}

fn structure(p: vec3f) -> f32 {
  let base = macroAt(p);
  let kind = i32(uCommon.coeff.z);
  let erosion = uCommon.coeff.y;
  let offset = uCommon.offset.xyz;
  if (base < -0.61 && kind != 7 && kind != 6 && kind != 2 && kind != 3) { return -0.5; }
  let m = noise3(p * 0.077);
  let a = noise3(0.147 * p + 0.064 * (m.brg - vec3f(0.5)));
  let b = noise3(0.359 * p + 0.046 * (a.rab - vec3f(0.5)));
  let c = noise3(0.782 * p + 0.041 * (b.rga - vec3f(0.5)));
  if (kind == 2) {
    let curve = 0.24 * sin(0.75 * p.x + 0.48 * p.z + offset.z * 4.0) + 0.27 * sin(p.z * 0.8);
    let pos = p - vec3f(0.0, curve + 0.13 * p.x - 0.019 * p.x * p.x, 0.21 * p.x);
    let tails = noise3(pos * vec3f(0.052, 0.61, 0.239) + 0.069 * (m.rga - vec3f(0.5)));
    let fibres = noise3(pos * vec3f(0.076, 1.41, 0.61) + 0.041 * (tails.rgb - vec3f(0.5)));
    let lines = 0.48 * (tails.r - 0.5) + 0.26 * cell(tails) + 0.18 * cell(fibres) + 0.16 * (fibres.r - 0.5);
    return 0.44 * macroAt(pos + 0.31 * (m.brg - vec3f(0.5))) + erosion * lines - 0.131;
  }
  if (kind == 3) {
    var q = p;
    q.y += 0.019 * p.x * p.x + 0.01 * p.z * p.z + 0.032 * sin(p.x * 1.72 + offset.y * 6.0);
    let dl = macroAt(q + 0.09 * (a.rgb - vec3f(0.5)));
    return dl + erosion * (0.079 * (m.r - 0.5) + 0.049 * cell(b) + 0.033 * cell(c));
  }
  if (kind == 4) {
    return macroAt(p + 0.235 * (m.gbr - vec3f(0.5)) + 0.133 * (a.rgb - vec3f(0.5))) +
      0.25 * (m.r - 0.5) + erosion * (0.106 * cell(a) + 0.06 * cell(b) + 0.053 * cell(c));
  }
  let q = p + 0.49 * (a.rbg - vec3f(0.5)) + 0.28 * (m.gbr - vec3f(0.5));
  var d = macroAt(q);
  if (kind == 6) {
    let axis = p.xz - vec2f(-1.04 + p.y * 0.24, -0.23) + 0.44 * (m.gb - vec2f(0.5));
    let radius = length(axis * vec2f(0.96, 1.14));
    let spin = atan2(axis.y, axis.x) + offset.x * 6.28;
    let band = p.y + 0.17 * radius + 0.39 * sin(spin * 2.0 + radius * 0.61) + 0.49 * (m.r - 0.5);
    let shelf = 0.32 - abs(fract(0.81 * band + 0.13 * sin(spin)) - 0.5);
    let wall = 1.67 + 0.96 * p.y + 0.79 * sin(band * 4.9) + 0.63 * sin(spin * 3.0 - p.y) +
      0.53 * (a.g - 0.5) - radius;
    let lathe = min(min(wall, 0.65 * shelf), min(p.y - 1.27, 6.2 - p.y));
    d = max(d - 0.28, lathe * 2.32);
    return d + 0.38 * (a.r - 0.5) +
      erosion * (0.28 * cell(b) + 0.182 * cell(c) + 0.21 * (b.r - 0.5) - 0.018);
  }
  if (kind == 7) {
    let sea = 1.26 + 1.22 * (m.r - 0.5) + 0.91 * cell(a) - p.y;
    d = max(d, min(sea, p.y + 0.6));
  }
  if (kind == 1 && p.y > 7.0) {
    let ice = noise3(p * vec3f(0.038, 0.58, 0.21) + 0.044 * (a.grb - vec3f(0.5)));
    d += sstep(7.0, 8.3, p.y) * (0.53 * (ice.r - 0.5) + 0.39 * cell(ice));
  }
  d += 0.58 * (m.r - 0.5) + 0.52 * cell(a) + 0.23 * (a.r - 0.5);
  d += erosion * (0.43 * cell(b) + 0.275 * cell(c) + 0.24 * (b.r - 0.5) - 0.045);
  if (kind != 0) { return min(d, p.y + 0.08 + 0.14 * (m.g - 0.5) + 0.15 * cell(b)); }
  // Dry air entrained between rising columns leaves irregular, connected
  // low-density pockets. They admit sunlight well inside the formation.
  let axis2 = vec3f(0.48 + 0.27 * sin(1.8 * p.z + offset.y * 5.0),
    1.99 + 0.24 * sin(1.47 * p.z + 0.3) + 0.15 * p.x, 0.0);
  let gap = (p.xy - axis2.xy) + 0.57 * (m.br - vec2f(0.5)) + 0.33 * (a.rb - vec2f(0.5));
  let ch = length(gap * vec2f(0.91, 1.24)) - 0.54 - 0.18 * sin(p.z * 2.1 + offset.x * 6.0);
  let cleft = length(vec2f(p.y - axis2.y + 0.26 * (a.g - 0.5), p.z - 0.6 * p.x + 0.34 * (m.r - 0.5))) - 0.48;
  d = min(d, min(ch, cleft) + 0.56 * (a.r - 0.5) + 0.31 * cell(b) + 0.17 * cell(c));
  // The condensation level flattens only the underside.
  d = min(d, p.y + 0.095 + 0.18 * (m.g - 0.5) + 0.11 * cell(b));
  return d;
}
