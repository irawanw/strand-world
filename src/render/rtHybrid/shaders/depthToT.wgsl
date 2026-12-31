// depthToT.wgsl — R4 spike (playbook §7). Read three's raster depth (WebGPU NDC z in [0,1],
// three default, not reversed) and write the linear ray distance t into an r32float storage
// texture. Inputs: invViewProj (clip->world), camera pos/fwd, near/far, a depth texture and the
// storage texture. Output: t in metres (0 for background). Invariants: viewZ = near*far /
// (far - d*(far-near)); t = viewZ / dot(rayDir, camFwd), so at the centre pixel rayDir == camFwd
// and t == viewZ. Spaces: world for the ray, texture coords for the loads/stores.

struct Params {
  invViewProj: mat4x4f,
  camPos: vec3f, near: f32,
  camFwd: vec3f, far: f32,
  width: u32, height: u32, pad0: u32, pad1: u32,
};
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var outT: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.width || gid.y >= p.height) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(f32(p.width), f32(p.height));
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let pN = p.invViewProj * vec4f(ndc, 0.0, 1.0);
  let pF = p.invViewProj * vec4f(ndc, 1.0, 1.0);
  let o = pN.xyz / pN.w;
  let dir = normalize(pF.xyz / pF.w - o);
  let d = textureLoad(depthTex, vec2i(gid.xy), 0);
  let viewZ = p.near * p.far / max(p.far - d * (p.far - p.near), 1e-6);
  let t = select(viewZ / max(dot(dir, p.camFwd), 1e-4), 0.0, d >= 1.0);
  textureStore(outT, vec2i(gid.xy), vec4f(t, 0.0, 0.0, 1.0));
}
