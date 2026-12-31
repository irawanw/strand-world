// Forest sun-depth resources and cascade shade helpers. Included after the main bindings and
// before the trace kernel so the module-scope declarations stay together.
@group(0) @binding(44) var forestSunMap: texture_depth_2d;    // near cascade, 1024²
@group(0) @binding(45) var forestSunSamp: sampler_comparison;
@group(0) @binding(46) var forestSunFarMap: texture_depth_2d; // far cascade (whole forest), 4096² (FX8)
override FSUN: bool = true;

/** q.xy in [0,1], ndc.z in z, w = 1 when p projects inside this cascade. */
fn sunCascadeCoord(p: vec3f, layer: i32) -> vec4f {
  var vp: mat4x4f = sunVPs[5];
  if (layer == 0) { vp = sunVPs[4]; }
  let c = vp * vec4f(p, 1.0);
  if (c.w <= 0.0) { return vec4f(0.0, 0.0, 0.0, 0.0); }
  let ndc = c.xyz / c.w;
  let q = ndc.xy * 0.5 + 0.5;
  let ok = q.x >= 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0 && ndc.z >= 0.0 && ndc.z <= 1.0;
  return vec4f(q, ndc.z, select(0.0, 1.0, ok));
}

/** Depth bias of a cascade, in metres: a fixed part plus 1.5 shadow texels (the march hit is
 * exact, so only the texel footprint of a sloped crown/ground needs covering). */
// values: config/forestShadow.ts biasM / biasTexels, passed as pipeline constants (renderSetup.ts)
override SUN_BIAS_M: f32;
override SUN_BIAS_TEXELS: f32;

/** 3x3 PCF in one cascade (0 = near map, 1 = far map). Returns 1 = lit, 0 = shadowed. The bias is converted from metres
 * with the layer's own ortho matrix: row 0 length = 1 / half-width, row 2 length = 1 / depth range. */
fn sunCascadePCF(p: vec3f, layer: i32) -> f32 {
  let c = sunCascadeCoord(p, layer);
  if (c.w < 0.5) { return 1.0; }
  var vp: mat4x4f = sunVPs[5];
  if (layer == 0) { vp = sunVPs[4]; }
  var dim = vec2f(textureDimensions(forestSunFarMap));
  if (layer == 0) { dim = vec2f(textureDimensions(forestSunMap)); }
  let halfW = 1.0 / length(vec3f(vp[0][0], vp[1][0], vp[2][0]));
  let biasM = SUN_BIAS_M + SUN_BIAS_TEXELS * 2.0 * halfW / dim.x;
  let bias = biasM * length(vec3f(vp[0][2], vp[1][2], vp[2][2]));
  let uv = vec2f(c.x, 1.0 - c.y);
  if (layer == 0) { return pcf3x3(forestSunMap, uv, c.z - bias, 1.0 / dim); }
  return pcf3x3(forestSunFarMap, uv, c.z - bias, 1.0 / dim);
}

/** 3x3 compare taps around uv in one depth map; 1 = lit. */
fn pcf3x3(t: texture_depth_2d, uv: vec2f, refZ: f32, texel: vec2f) -> f32 {
  var lit = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      lit += textureSampleCompareLevel(t, forestSunSamp,
        clamp(uv + vec2f(f32(x), f32(y)) * texel, vec2f(0.0), vec2f(1.0)), refZ);
    }
  }
  return lit / 9.0;
}

/**
 * The near cascade is only +-120 m (texel-snapped, follows the camera); the far one holds the whole
 * forest (fitted per sun, FX6). Use near in its core, cross-fade across its outer 15 %, then fall
 * back to far. Lit only if neither covers p.
 */
fn forestSunShadow(p: vec3f) -> f32 {
  let nq = sunCascadeCoord(p, 0);
  let fq = sunCascadeCoord(p, 1);
  if (nq.w > 0.5) {
    let e = max(abs(nq.x * 2.0 - 1.0), abs(nq.y * 2.0 - 1.0));
    if (e <= 0.85) { return sunCascadePCF(p, 0); }
    if (e < 0.96) {
      let t = clamp((e - 0.85) / 0.11, 0.0, 1.0);
      if (fq.w > 0.5) { return mix(sunCascadePCF(p, 0), sunCascadePCF(p, 1), t); }
      return sunCascadePCF(p, 0);
    }
  }
  if (fq.w > 0.5) {
    // fade to lit over the far map's outer 20 %: no hard shadow edge, and its 50 m snap cannot pop
    let ef = max(abs(fq.x * 2.0 - 1.0), abs(fq.y * 2.0 - 1.0));
    return mix(sunCascadePCF(p, 1), 1.0, smoothstep(0.8, 1.0, ef));
  }
  return 1.0;
}

/** Forest crowns shade themselves and each other in the sun-depth map. p is already offset toward
 * the sun by the caller (impostorShade.wgsl, SI's 5 cm + 0.02 % t impostor shadow-ray offset). */
fn forestCrownShade(p: vec3f, sh: f32) -> f32 {
  if (!FOREST_ON || !FSUN) { return sh; }
  return min(sh, forestSunShadow(p));
}

/** Ground and hero-mesh pixels take the darker of their usual shadow and the canopy shadow. */
fn forestSunShade(p: vec3f, isGround: bool, isHeroPixel: bool, sh: f32) -> f32 {
  if (FOREST_ON && FSUN && (isGround || isHeroPixel)) { return min(sh, forestSunShadow(p)); }
  return sh;
}
