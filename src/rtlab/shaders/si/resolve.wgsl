// resolve.wgsl - P5: port of SmartImposter shaders/resolve.comp (MIT, branch pr1) to WGSL.
// Area-weighted supersample downsample of the TAA history: each output pixel covers a [lo,hi)
// footprint in render pixels. Samples are tonemapped BEFORE averaging (bright sky through dark
// leaves anti-aliases cleanly). ACES + exposure + 1/2.2 gamma is SI's display() verbatim.
@group(0) @binding(0) var accumImg: texture_2d<f32>;
@group(0) @binding(1) var outImg: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> cfg: vec4f; // scale, invCount, exposure, tonemap(0/1)

fn aces(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
fn display(hdr: vec3f) -> vec3f {
  return select(clamp(hdr, vec3f(0.0), vec3f(1.0)), pow(aces(hdr * cfg.z), vec3f(1.0 / 2.2)), cfg.w > 0.5);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  let os = vec2i(textureDimensions(outImg));
  if (any(p >= os)) { return; }
  let ins = vec2i(textureDimensions(accumImg));
  let scale = cfg.x;
  let lo = vec2f(p) * scale;
  let hi = lo + scale;
  let i0 = vec2i(floor(lo));
  let i1 = min(vec2i(ceil(hi)) - 1, ins - 1);
  var sum = vec3f(0.0);
  var wsum = 0.0;
  for (var y = i0.y; y <= i1.y; y++) {
    let wy = min(hi.y, f32(y + 1)) - max(lo.y, f32(y));
    for (var x = i0.x; x <= i1.x; x++) {
      let wx = min(hi.x, f32(x + 1)) - max(lo.x, f32(x));
      let w = max(wx, 0.0) * max(wy, 0.0);
      let c = textureLoad(accumImg, vec2i(x, y), 0).rgb * cfg.y;
      sum += display(c) * w;
      wsum += w;
    }
  }
  textureStore(outImg, p, vec4f(sum / max(wsum, 1e-6), 1.0));
}
