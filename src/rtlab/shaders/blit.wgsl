// blit.wgsl - fullscreen triangle: copy the march output texture to the WebGPU canvas.
// One texture + linear sampler; the UVs match the canvas (both top-left origin).
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VOut;
  o.pos = vec4f(p[i], 0.0, 1.0);
  // NDC y=+1 is the TOP of the screen, but texture v=0 is the first (top) row of outTex,
  // which the march wrote with gid.y=0 at ndc.y=+1. Flip v or the whole image mirrors.
  o.uv = vec2f((p[i].x + 1.0) * 0.5, (1.0 - p[i].y) * 0.5);
  return o;
}

@fragment
fn fs(v: VOut) -> @location(0) vec4f { return textureSample(src, samp, v.uv); }
