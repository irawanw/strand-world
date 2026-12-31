// taa.wgsl - P5: port of SmartImposter shaders/taa.comp (MIT, branch pr1) to WGSL.
// Render-resolution temporal pass. Globals is the same 16-vec4 UBO as siMain.wgsl, so the
// reprojection basis (camFwd/Right/Up and prev*) is byte-for-byte SI's. The current frame's
// hit distance is packed into curTex.a (taa.comp reads a separate r32f depth image).
// Still camera: exact running average. Moving camera: Catmull-Rom reprojection + YCoCg
// variance-box clip + 10% new frame, all on Karis-tonemapped values.
struct Globals {
  camPos: vec4f, camRight: vec4f, camUp: vec4f, camFwd: vec4f,
  sunDir: vec4f, params: vec4f, iparams: vec4u, lodParams: vec4f,
  prevPos: vec4f, prevRight: vec4f, prevUp: vec4f, prevFwd: vec4f,
  extra: vec4f, planet: vec4f
};
@group(0) @binding(0) var curTex: texture_2d<f32>;
@group(0) @binding(1) var histPrev: texture_2d<f32>;
@group(0) @binding(2) var histNext: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<uniform> g: Globals;
@group(0) @binding(4) var<uniform> cfg: vec4u; // reset, still, W(render), H(render)

const MAX_DIST = 60000.0;
fn tm(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn itm(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4); }
fn toY(c: vec3f) -> vec3f {
  return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn fromY(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
fn gsz() -> vec2i { return vec2i(i32(cfg.z), i32(cfg.w)); }
fn histAt(q: vec2i) -> vec3f {
  return tm(textureLoad(histPrev, clamp(q, vec2i(0), gsz() - 1), 0).rgb);
}

fn historyCatmullRom(pos: vec2f) -> vec3f {
  let s = pos - 0.5;
  let i = floor(s);
  let f = s - i;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let wx = array<f32, 4>(w0.x, w1.x, w2.x, w3.x);
  let wy = array<f32, 4>(w0.y, w1.y, w2.y, w3.y);
  var sum = vec3f(0.0);
  let base = vec2i(i) - 1;
  for (var y = 0u; y < 4u; y++) {
    for (var x = 0u; x < 4u; x++) { sum += histAt(base + vec2i(i32(x), i32(y))) * (wx[x] * wy[y]); }
  }
  return max(sum, vec3f(0.0));
}
fn clipToBox(bmin: vec3f, bmax: vec3f, h: vec3f) -> vec3f {
  let c = 0.5 * (bmax + bmin);
  let e = 0.5 * (bmax - bmin) + 1e-5;
  let v = h - c;
  let a = abs(v / e);
  let m = max(a.x, max(a.y, a.z));
  return select(h, c + v / m, m > 1.0);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  let gs = gsz();
  if (any(p >= gs)) { return; }
  let c4 = textureLoad(curTex, p, 0);
  let cur = c4.rgb;
  let t = min(c4.a, MAX_DIST);
  if (cfg.x != 0u) { textureStore(histNext, p, vec4f(cur, t)); return; }
  if (cfg.y > 0u) {
    let h0 = textureLoad(histPrev, p, 0);
    textureStore(histNext, p, vec4f(mix(h0.rgb, cur, 1.0 / f32(cfg.y + 1u)), t));
    return;
  }
  // Reproject this pixel's hit point into the previous frame (SI taa.comp verbatim).
  let ndc = (vec2f(p) + 0.5) / vec2f(gs) * 2.0 - 1.0;
  let dir = normalize(g.camFwd.xyz + g.camRight.xyz * (ndc.x * g.camRight.w) - g.camUp.xyz * (ndc.y * g.camUp.w));
  let X = g.camPos.xyz + dir * t;
  let v = X - g.prevPos.xyz;
  let z = dot(v, g.prevFwd.xyz);
  let pndc = vec2f(dot(v, g.prevRight.xyz) / (z * g.prevRight.w), -dot(v, g.prevUp.xyz) / (z * g.prevUp.w));
  let ppos = (pndc * 0.5 + 0.5) * vec2f(gs);
  let onScreen = z > 1e-3 && all(ppos >= vec2f(0.0)) && all(ppos < vec2f(gs));
  var valid = onScreen;
  if (valid) {
    let expected = min(length(v), MAX_DIST);
    let q = vec2i(floor(ppos - 0.5));
    var matched = false;
    for (var k = 0u; k < 4u; k++) {
      let hd = textureLoad(histPrev, clamp(q + vec2i(i32(k & 1u), i32(k >> 1u)), vec2i(0), gs - 1), 0).a;
      matched = matched || abs(hd - expected) <= 0.08 * expected + 0.05;
    }
    valid = matched;
  }
  var m1 = vec3f(0.0); var m2 = vec3f(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = toY(tm(textureLoad(curTex, clamp(p + vec2i(dx, dy), vec2i(0), gs - 1), 0).rgb));
      m1 += c; m2 += c * c;
    }
  }
  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
  let GAMMA = 1.25;
  let curY = toY(tm(cur));
  var outY = curY;
  if (valid) {
    let histY = clipToBox(mean - GAMMA * sigma, mean + GAMMA * sigma, toY(historyCatmullRom(ppos)));
    outY = mix(histY, curY, 0.1);
  }
  if (g.iparams.y == 7u) {
    textureStore(histNext, p, vec4f(select(vec3f(1.0, 0.0, 1.0), itm(historyCatmullRom(ppos)), valid), t));
    return;
  }
  if (g.iparams.y == 6u) {
    let c = select(select(vec3f(0.1, 0.1, 0.9), vec3f(0.9, 0.1, 0.1), onScreen), vec3f(0.1, 0.8, 0.1), valid);
    textureStore(histNext, p, vec4f(c, t));
    return;
  }
  textureStore(histNext, p, vec4f(itm(max(fromY(outY), vec3f(0.0))), t));
}
