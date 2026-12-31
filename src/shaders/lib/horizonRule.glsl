/* lib/horizonRule.glsl - the horizon rule's per-instance leave (src/lod/horizonRule.ts):
 * keep the shape, sink straight down, haze first. Compiled only under HZ_RULE.
 * Inputs: the instance ground point, its camera distance, its own far edge and band
 * (metres). Output: hzLeave(): x = sink progress 0..1 (1 = fully under), y = haze
 * progress 0..1 (rises over the whole band, before the sink finishes).
 * Invariants: the start of an instance's sink is an INTEGER hash of its root (no float
 * ramp, no time term), so every frame and every screenshot agrees; nothing here is per
 * pixel. */
#ifndef STRAND_HORIZONRULE_GLSL
#define STRAND_HORIZONRULE_GLSL
#ifdef HZ_RULE
float hzCoin(vec2 xz) {
  ivec2 c = ivec2(floor(xz * 4.0));
  uint x = uint(c.x) * 0x27d4eb2du ^ uint(c.y) * 0x165667b1u;
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return float(x >> 8) * (1.0 / 16777216.0);
}

vec2 hzLeave(vec2 xz, float d, float edgeM, float bandM) {
  float t = clamp((d - (edgeM - bandM)) / max(bandM, 1e-3), 0.0, 1.0);
  float start = hzCoin(xz) * (1.0 - HZ_SINK_SHARE);
  float s = smoothstep(0.0, 1.0, clamp((t - start) / HZ_SINK_SHARE, 0.0, 1.0));
  return vec2(s, max(t, s));
}
#endif
#endif
