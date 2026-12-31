// sharpen.wgsl - P5: port of SmartImposter shaders/sharpen.comp (MIT, branch pr1) to WGSL.
// Contrast Adaptive Sharpening (AMD FidelityFX CAS) on the display-referred image. Restores fine
// leaf detail softened by TAA and the supersample downscale; limits the sharpen near strong edges.
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> cfg: vec4f; // x = sharpness (0 off .. 1 max)

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  let size = vec2i(textureDimensions(dst));
  if (any(p >= size)) { return; }
  let e = textureLoad(src, p, 0).rgb;
  if (cfg.x <= 0.0) { textureStore(dst, p, vec4f(e, 1.0)); return; }
  let hi = size - 1;
  let a = textureLoad(src, clamp(p + vec2i(-1, -1), vec2i(0), hi), 0).rgb;
  let b = textureLoad(src, clamp(p + vec2i(0, -1), vec2i(0), hi), 0).rgb;
  let c = textureLoad(src, clamp(p + vec2i(1, -1), vec2i(0), hi), 0).rgb;
  let d = textureLoad(src, clamp(p + vec2i(-1, 0), vec2i(0), hi), 0).rgb;
  let f = textureLoad(src, clamp(p + vec2i(1, 0), vec2i(0), hi), 0).rgb;
  let g = textureLoad(src, clamp(p + vec2i(-1, 1), vec2i(0), hi), 0).rgb;
  let h = textureLoad(src, clamp(p + vec2i(0, 1), vec2i(0), hi), 0).rgb;
  let i = textureLoad(src, clamp(p + vec2i(1, 1), vec2i(0), hi), 0).rgb;

  let mnCross = min(min(min(d, e), min(f, b)), h);
  let mxCross = max(max(max(d, e), max(f, b)), h);
  let mn = mnCross + min(mnCross, min(min(a, c), min(g, i)));
  let mx = mxCross + max(mxCross, max(max(a, c), max(g, i)));
  let amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3f(1e-5)), vec3f(0.0), vec3f(1.0)));
  let peak = -1.0 / mix(8.0, 5.0, clamp(cfg.x, 0.0, 1.0));
  let w = amp * peak;
  let outc = ((b + d + f + h) * w + e) / (1.0 + 4.0 * w);
  textureStore(dst, p, vec4f(clamp(outc, vec3f(0.0), vec3f(1.0)), 1.0));
}
