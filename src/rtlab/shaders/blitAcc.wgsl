// blitAcc.wgsl - display an accumulated f32 RGBA buffer (summed over N frames) on the canvas.
// v=0 maps to buffer row 0, which the march wrote at ndc.y=+1 (screen top) -> flip v here.
@group(0) @binding(0) var<storage, read> acc: array<vec4f>;
struct P { n: f32, width: u32, height: u32, pad: u32 };
@group(0) @binding(1) var<uniform> p: P;
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let q = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VOut;
  o.pos = vec4f(q[i], 0.0, 1.0);
  o.uv = vec2f((q[i].x + 1.0) * 0.5, (1.0 - q[i].y) * 0.5);
  return o;
}

@fragment
fn fs(v: VOut) -> @location(0) vec4f {
  let xy = clamp(vec2i(v.uv * vec2f(f32(p.width), f32(p.height))), vec2i(0), vec2i(i32(p.width) - 1, i32(p.height) - 1));
  return vec4f(acc[xy.y * i32(p.width) + xy.x].rgb / p.n, 1.0);
}
