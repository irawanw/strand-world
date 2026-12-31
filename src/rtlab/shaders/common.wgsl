// common.wgsl - shared structs + ports of SmartImposter shared.glsl (pr1).
// Concatenated BEFORE trace.wgsl / shadow.wgsl (WGSL has no #include).
// Cam is 96 B: 6 x (vec3f + f32) + jitter/frame/tmax/sun = written as Float32Array(24).

struct Cam {
  pos: vec3f, tanHalf: f32,
  fwd: vec3f, aspect: f32,
  right: vec3f, width: f32,
  up: vec3f, height: f32,
  jitter: vec2f, frame: f32, tMax: f32,
  sunDir: vec3f, pad0: f32,
};
struct Node  { bmin: vec3f, a: u32, bmax: vec3f, b: u32 };        // 32 B; leaf: a = first|0x80000000, b = count
struct Node4 { mn: array<vec4f, 4>, mx: array<vec4f, 4> };       // 128 B; f.2 BVH4 (trace4.wgsl)
struct Box   { bmin: vec3f, plant: u32, bmax: vec3f, pad: u32 };  // 32 B per plant, world space (R1)
struct Plant { pos: vec3f, yawScale: u32, varSeed: u32, stateTint: u32, pad0: u32, pad1: u32 }; // 32 B

fn pcg(v: u32) -> u32 { let s = v * 747796405u + 2891336453u; let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
fn hash2(v: vec2u) -> u32 { return pcg(v.x ^ pcg(v.y + 0x9e3779b9u)); }
fn rnd01(s: ptr<function, u32>) -> f32 { *s = pcg(*s); return f32(*s) * (1.0 / 4294967296.0); }

fn hemiOctEncode(d0: vec3f) -> vec2f {
  var d = vec3f(d0.x, max(d0.y, 0.0), d0.z);
  d = d / (abs(d.x) + d.y + abs(d.z));
  return vec2f(d.x + d.z, d.x - d.z) * 0.5 + 0.5;
}
fn hemiOctDecode(uv: vec2f) -> vec3f {
  let o = uv * 2.0 - 1.0; let p = vec2f(o.x + o.y, o.x - o.y) * 0.5;
  return normalize(vec3f(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
}
fn frameDir(cell: vec2f, N: f32) -> vec3f { return hemiOctDecode(cell / (N - 1.0)); }
fn frameBasis(f: vec3f, r: ptr<function, vec3f>, u: ptr<function, vec3f>) {
  let up = select(vec3f(0, 1, 0), vec3f(0, 0, -1), abs(f.y) > 0.999);
  *r = normalize(cross(up, f)); *u = cross(f, *r);
}
fn hitAABB(o: vec3f, invD: vec3f, bmin: vec3f, bmax: vec3f, tMax: f32) -> vec2f {
  let ta = (bmin - o) * invD; let tb = (bmax - o) * invD;
  let tmn = min(ta, tb); let tmx = max(ta, tb);
  return vec2f(max(max(tmn.x, tmn.y), max(tmn.z, 0.0)), min(min(tmx.x, tmx.y), min(tmx.z, tMax)));
}
fn camRay(c: Cam, pix: vec2f) -> vec3f {   // pix = pixel centre + jitter, in pixels
  let ndc = vec2f(pix.x / c.width * 2.0 - 1.0, 1.0 - pix.y / c.height * 2.0);
  return normalize(c.fwd + c.right * (ndc.x * c.aspect * c.tanHalf) + c.up * (ndc.y * c.tanHalf));
}
