/* lib/vegReveal.glsl - the arrival fade for streamed instances (rock, shrub,
 * tree, palm - everything on the shared cell stream; the grass has its own rig).
 *
 * Why: a cell stream rebuilds only every `rebuildDistM` metres, and its instance
 * cap and LOD bands shift as the camera moves, so a cell can become drawable
 * while it is ALREADY close - standing still and then walking, a bush row simply
 * appears at full strength in one frame (seam_gate measured the region-step of
 * that pop at 3.6). The stream stamps I_BIRTH (the uTime second the cell landed)
 * into the instance record; this ramps the keep gate from it, so a late arrival
 * dithers in over `uRevealS` instead of popping.
 *
 * Inputs: aBirth (instance attribute, uTime seconds), uTime, uRevealS.
 * Output: vegReveal() - 1 solid, 0 not yet.
 * Invariants:
 *   - this chunk OWNS the `uTime` declaration for every vertex shader that
 *     includes it (lib/vegVert.glsl used to): a second declaration in the same
 *     program is a compile error, so a new includer must NOT declare uTime;
 *   - the dissolve in lib/dither.glsl is a threshold on `keep`, so multiplying
 *     the ramp in BEFORE the dissolve makes a half-revealed instance dither at
 *     partial density - no new state, no alpha, no sorting.
 * How to change safely: `uRevealS` rides the shared uniform object (U), so
 * every veg material sets it for free; the duration lives in SCATTER_V1.revealS. */
#ifndef STRAND_VEGREVEAL_GLSL
#define STRAND_VEGREVEAL_GLSL

uniform float uTime; // seconds since boot: the stream's and the wind's clock
uniform float uRevealS; // reveal window, seconds; <= 0 disables the ramp

attribute float aBirth; // the uTime second this instance became drawable

/** 1 = fully arrived, 0 = not yet. Records that landed long ago (the normal
 * case) short-circuit to 1 with no visible cost. */
float vegReveal() {
  if (uRevealS <= 0.0) return 1.0;
  return smoothstep(aBirth, aBirth + uRevealS, uTime);
}

/** RL2.11e/g: the ONE coin a plant flips on - a deterministic 0..1 from its own
 * ground point (no time term: the same seed gives the same plant on the same side
 * in every frame and every screenshot).
 * RL2.11g (planner 01:05): an INTEGER hash, not a float one. The first version
 * (`fract(dot(fract(xz * 0.0137), vec2(12.99, 78.23)) * 0.1131)`) was a LINEAR ramp
 * of position wrapped ~10x per 73 m, so plants in the fade band switched in
 * STRIPES that swept across the land as the player walked. The integer mix below
 * (a 4 m cell, Dave Hoskins' hash1i-style xor-multiply-shift) has no float step to
 * collapse at |xz| ~ 5 km, which is the same trap that drew the RL2.11 star tiles. */
float vegCoin(vec2 xz) {
  ivec2 c = ivec2(floor(xz * 4.0));
  uint x = uint(c.x) * 0x8da6b343u ^ uint(c.y) * 0xd8163841u;
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return float(x >> 8) * (1.0 / 16777216.0);
}

/** The arrival as a per-INSTANCE switch (user report: far trees "flashing" while
 * flying = hundreds of arrivals dithering at once through lib/dither.glsl's 4x4
 * door). Each instance flips solid at its own moment inside the reveal window,
 * from a deterministic integer hash of its root (the RL2.11g coin rule: no float
 * ramp, no time term), so the field still arrives over uRevealS but no pixel ever
 * shows a screen door. Returns exactly 1 once the window is over. */
float vegArrive(vec2 xz) {
  float r = vegReveal();
  if (r >= 1.0) return 1.0;
  ivec2 c = ivec2(floor(xz * 4.0));
  uint x = uint(c.x) * 0x9e3779b1u ^ uint(c.y) * 0x85ebca77u;
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return r > float(x >> 8) * (1.0 / 16777216.0) ? 1.0 : 0.0;
}
#endif
