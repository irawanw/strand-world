/* plumeCardBake.frag.glsl - CP2.6: bake the grass seed-head card, one draw.
 *
 * Purpose: paint a 128x256 RGBA seed-spike card: ~60 soft ellipses (semi-axes
 * uCard.yz of the card) climbing the card, each pushed sideways by a hash within
 * +-uCard.w, alpha the union of their soft masks, colour uColour modulated per
 * ellipse and darker toward the base. Nothing samples it live until CP2.7.
 * Inputs (uniforms): uColour vec3 linear; uCard vec4 (ellipses, axX, axY, spread);
 * uPx vec2 (target size). Varyings: none - the full-screen triangle's
 * gl_FragCoord gives the texel centre.
 * Outputs: fragColor = vec4(colour, alpha), linear, premultiplied nowhere.
 * Invariants:
 *   - the hash is lib/hash.glsl (sin-free, deterministic): the same card every boot;
 *   - the loop bound is a constant 128 with an early break, so `ellipses` is a knob;
 *   - union alpha (`ea > a` wins the colour) so later ellipses never dim earlier ones.
 * How to change safely: keep uv in [0,1] of the card; the plate view and the mean
 * read-back (Recipe H7) both assume one card filling the target. */
// highp int is load-bearing: hash.glsl's uint mixing wraps to ~0 without it
// (the macroBake.frag trap, same lesson).
precision highp float;
precision highp int;

#include "lib/hash.glsl"

uniform vec3 uColour;
uniform vec4 uCard; // (ellipses, axX, axY, spread)
uniform vec2 uPx;
layout(location = 0) out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uPx;
  float a = 0.0;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 128; i++) {
    float fi = float(i);
    if (fi >= uCard.x) break;
    float t = fi / uCard.x; // 0 at the base of the spike, 1 at the tip
    float hs = hash12(vec2(fi + 1.0, 3.7));
    float hc = hash12(vec2(fi + 1.0, 9.1));
    vec2 c = vec2(0.5 + (hs - 0.5) * 2.0 * uCard.w, 0.25 + 0.7 * t);
    float r = length((uv - c) / uCard.yz);
    float ea = 1.0 - smoothstep(0.8, 1.0, r);
    if (ea > a) {
      a = ea;
      col = uColour * (0.8 + 0.4 * hc) * (0.78 + 0.22 * t); // lower ellipses darker
    }
  }
  fragColor = vec4(col, a);
}
