// atlasFix.wgsl - X5k: morphology CLOSING on atlas coverage + edge colour/depth padding.
// Pass 1 (dilate): 3x3 max of alpha; carries the unpremultiplied colour/depth of the winning texel.
// Pass 2 (closePad): 3x3 min of the dilated alpha fills holes WITHOUT growing the outline;
//   colour/depth is taken from the nearest (max-alpha) opaque texel in a 5x5 window of the raw
//   atlas and premultiplied by the closed alpha, so filtering never pulls in black texels.
// Min-thickness + coverage-preserving mips (X5d) stay in mipgen.wgsl / the march shaders.
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var src2: texture_2d<f32>;
struct P { w: u32, h: u32, p0: u32, p1: u32 };
@group(0) @binding(3) var<uniform> p: P;

fn unpack(v: vec4f) -> vec4f {
  if (v.a <= 0.02) { return vec4f(0.0); }
  return vec4f(v.r / v.a, v.g / v.a, v.b / v.a, 1.0); // rgb,b unpremultiplied; a=1 marker
}

@compute @workgroup_size(8, 8)
fn dilate(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.w || gid.y >= p.h) { return; }
  let xy = vec2i(gid.xy);
  let hi = vec2i(i32(p.w) - 1, i32(p.h) - 1);
  var best = 0.0;
  var bestU = vec4f(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let v = textureLoad(src, clamp(xy + vec2i(dx, dy), vec2i(0), hi), 0);
      if (v.a > best) { best = v.a; bestU = unpack(v); }
    }
  }
  // Store unpremultiplied colour/depth in rgb/b; a carries dilated coverage.
  textureStore(dst, xy, vec4f(bestU.r, bestU.g, bestU.b, best));
}

@compute @workgroup_size(8, 8)
fn closePad(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.w || gid.y >= p.h) { return; }
  let xy = vec2i(gid.xy);
  let hi = vec2i(i32(p.w) - 1, i32(p.h) - 1);
  // Closing = erosion of the dilation: fills sub-3x3 holes, restores the original outline.
  var closed = 1.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      closed = min(closed, textureLoad(src, clamp(xy + vec2i(dx, dy), vec2i(0), hi), 0).a);
    }
  }
  // Colour/depth from the most-opaque raw texel in a 5x5 window (never a black/empty texel).
  var bestRaw = 0.0;
  var col = vec3f(0.0);
  var dep = 0.0;
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      let v = textureLoad(src2, clamp(xy + vec2i(dx, dy), vec2i(0), hi), 0);
      if (v.a > bestRaw) { bestRaw = v.a; col = v.rgb / max(v.a, 0.02); dep = v.b / max(v.a, 0.02); }
    }
  }
  textureStore(dst, xy, vec4f(col.r * closed, col.g * closed, col.b * closed, closed));
}

// FIX11b: albedo alpha is Toksvig L, NOT coverage. At mip 0 L must be exactly 1.
@compute @workgroup_size(8, 8)
fn closePadAlb(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.w || gid.y >= p.h) { return; }
  let xy = vec2i(gid.xy);
  let hi = vec2i(i32(p.w) - 1, i32(p.h) - 1);
  var closed = 1.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      closed = min(closed, textureLoad(src, clamp(xy + vec2i(dx, dy), vec2i(0), hi), 0).a);
    }
  }
  var bestRaw = 0.0; var col = vec3f(0.0);
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      let v = textureLoad(src2, clamp(xy + vec2i(dx, dy), vec2i(0), hi), 0);
      if (v.a > bestRaw) { bestRaw = v.a; col = v.rgb / max(v.a, 0.02); }
    }
  }
  textureStore(dst, xy, vec4f(col.r * closed, col.g * closed, col.b * closed, 1.0));
}
