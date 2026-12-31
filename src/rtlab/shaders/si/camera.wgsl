// camera.wgsl - R2: the ONLY definition of the SI camera projection and primary ray.
// Included by the hero raster VS, forestRaster.wgsl VS+FS and siMain.wgsl main. Host modules
// provide `g` with camPos/camRight/camUp/camFwd (and, where used, g.iparams for frame/accum).
// Helpers are prefixed cam* so the host's identically-named pcg/hash2/rnd do not redeclare.
// Pure refactor: every expression below is copied bit-for-bit from the three former copies.

/** Camera-relative pinhole projection. p is a WORLD position; clip.w = view-space depth. */
fn pinhole(p: vec3f) -> vec4f {
  let w = p - g.camPos.xyz;
  let z = dot(w, g.camFwd.xyz);
  let n = 0.05;
  let f = 1.0e5;
  return vec4f(dot(w, g.camRight.xyz) / g.camRight.w,
               dot(w, g.camUp.xyz) / g.camUp.w,
               z * f / (f - n) - n * f / (f - n), z);
}

fn pcg(v0: u32) -> u32 {
  let state = v0 * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn hash2(v: vec2u) -> u32 { return pcg(v.x ^ pcg(v.y + 0x9e3779b9u)); }
fn rnd(s: ptr<function, u32>) -> f32 { *s = pcg(*s); return f32(*s) * (1.0 / 4294967296.0); }

/** The one per-pixel RNG seed: SI main.rgen:111. Both the trace and forest FS start here. */
fn camSeed(px: vec2u, frame: u32) -> u32 { return hash2(px) ^ pcg(frame * 9781u + 17u); }
fn camHalton(v: u32, b: u32) -> f32 {
  var i = v; var f = 1.0; var r = 0.0;
  loop { if (i == 0u) { break; } f = f / f32(b); r = r + f * f32(i % b); i = i / b; }
  return r;
}
fn camTaaJitter(frame: u32) -> vec2f {
  let i = (frame % 32u) + 1u;
  return vec2f(camHalton(i, 2u), camHalton(i, 3u));
}

/**
 * SI main.rgen:111 jitter rule. First still frame (accum=0) uses deterministic Halton,
 * accumulated frames use per-pixel random jitter. px is in render pixels, W/H the render size.
 */
fn primaryRay(px: vec2u, W: u32, H: u32, frame: u32, accum: u32, rng: ptr<function, u32>) -> vec3f {
  // Use the CALLER's stream: the two rnd() draws advance it before secondary-ray sampling,
  // exactly as the old inline formula did (a private copy silently changed AO/shadow noise).
  let jitter = select(camTaaJitter(frame), vec2f(rnd(rng), rnd(rng)), accum > 0u);
  let ndc = (vec2f(px) + jitter) / vec2f(f32(W), f32(H)) * 2.0 - 1.0;
  return normalize(g.camFwd.xyz + g.camRight.xyz * (ndc.x * g.camRight.w) - g.camUp.xyz * (ndc.y * g.camUp.w));
}

/** Mesh/impostor complementary dither: a pixel shows the mesh where fadeHash < a and the impostor
 * elsewhere. The hero raster, the forest raster and the trace kernel must hash identically. */
fn fadeHash(px: vec2u, fr: u32) -> f32 {
  var v = px.x * 1973u + px.y * 9277u + fr * 26699u + 17u;
  v = (v * 747796405u + 2891336453u);
  v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  v = (v >> 22u) ^ v;
  return f32(v & 0xFFFFu) / 65535.0;
}
