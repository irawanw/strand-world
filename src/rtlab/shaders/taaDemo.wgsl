// Port of SmartImposter shaders/taa.comp (MIT, branch pr1) to WGSL for the r2 demo play loop.
// SmartImposter picks ONE of the 3 frames around the view per (pixel, frame, tree) and a random
// coverage threshold per sample; TAA is what turns those stochastic samples into a stable image.
// Same algorithm as the original:
//  - reproject this pixel's hit point (cur.a = hit distance) into the previous camera,
//  - reject on depth mismatch (disocclusion: 4 history texels, |hd - expected| <= 8 % + 5 cm),
//  - Catmull-Rom 4x4 history fetch, clipped to the 3x3 YCoCg variance box (gamma 1.25),
//  - blend 10 % of the new frame on Karis-tonemapped values,
//  - camera still: exact running average.
// Output goes to histNext (alpha = distance) and to the blit accumulation buffer (n = 1).

struct TaaU { invVP: mat4x4f, prevVP: mat4x4f, camPos: vec4f, prevPos: vec4f, cfg: vec4u }; // cfg: W, H, reset, still
@group(0) @binding(0) var curTex: texture_2d<f32>;
@group(0) @binding(1) var histPrev: texture_2d<f32>;
@group(0) @binding(2) var histNext: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<uniform> u: TaaU;
@group(0) @binding(4) var<storage, read_write> acc: array<vec4f>;

const MAX_DIST = 60000.0;
fn tm(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn itm(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4); }
fn toY(c: vec3f) -> vec3f { return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
fn fromY(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
fn sz() -> vec2i { return vec2i(i32(u.cfg.x), i32(u.cfg.y)); }
fn histAt(q: vec2i) -> vec3f { return tm(textureLoad(histPrev, clamp(q, vec2i(0), sz() - 1), 0).rgb); }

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
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) { sum += histAt(base + vec2i(x, y)) * (wx[x] * wy[y]); }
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
  let gs = sz();
  if (any(p >= gs)) { return; }
  let i = u32(p.y) * u.cfg.x + u32(p.x);
  let c4 = textureLoad(curTex, p, 0);
  let cur = c4.rgb;
  let t = min(c4.a, MAX_DIST);

  var outC = cur;
  if (u.cfg.z == 0u) {
    if (u.cfg.w > 0u) {
      outC = mix(textureLoad(histPrev, p, 0).rgb, cur, 1.0 / f32(u.cfg.w + 1u));
    } else {
      // reprojection of this pixel's hit point into the previous frame (same ray as marchDemo)
      let ndc = vec2f((f32(p.x) + 0.5) / f32(gs.x) * 2.0 - 1.0, 1.0 - (f32(p.y) + 0.5) / f32(gs.y) * 2.0);
      let pN = u.invVP * vec4f(ndc, 0.0, 1.0);
      let pF = u.invVP * vec4f(ndc, 1.0, 1.0);
      let o = pN.xyz / pN.w;
      let X = o + normalize(pF.xyz / pF.w - o) * t;
      let pc = u.prevVP * vec4f(X, 1.0);
      let pndc = pc.xy / pc.w;
      let ppos = vec2f(pndc.x * 0.5 + 0.5, 0.5 - pndc.y * 0.5) * vec2f(gs);
      var valid = pc.w > 1e-3 && all(ppos >= vec2f(0.0)) && all(ppos < vec2f(gs));
      if (valid) {
        let expected = min(length(X - u.prevPos.xyz), MAX_DIST);
        let q = vec2i(floor(ppos - 0.5));
        var hit = false;
        for (var k = 0; k < 4; k++) {
          let hd = textureLoad(histPrev, clamp(q + vec2i(k & 1, k >> 1), vec2i(0), gs - 1), 0).a;
          hit = hit || abs(hd - expected) <= 0.08 * expected + 0.05;
        }
        valid = hit;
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
      var outY = toY(tm(cur));
      if (valid) {
        let histY = clipToBox(mean - GAMMA * sigma, mean + GAMMA * sigma, toY(historyCatmullRom(ppos)));
        outY = mix(histY, outY, 0.1);
      }
      outC = itm(max(fromY(outY), vec3f(0.0)));
    }
  }
  textureStore(histNext, p, vec4f(outC, t));
  acc[i] = vec4f(outC, 1.0);
}
