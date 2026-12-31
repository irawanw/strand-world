/* config/grass/reveal.ts - the arrival fade for a grass patch that just streamed in
 * (docs/realism/R2_FIX.md RL2.9c). HARD RULE: no sudden pop.
 *
 * Purpose: the grass patch stream (render/grass/grassPatchCache.ts) samples a patch
 *   when the camera comes near and writes its instance record on the NEXT rebuild,
 *   which happens every `rebuildDistM` metres of walking. Until RL2.9c a record
 *   appeared at full strength in the first frame that carried it: the pop detector
 *   (bench/remote/pop_detect.mjs, c1 walk) counted 12-16 screen regions on the real
 *   arm where the grass pixels jump > 6 % and hold, against 3 on the live arm - and
 *   no kill arm (CARDS, MINPX, STANDIN, AIR, PLUME, SWARD) took the count to live's,
 *   so the owner is the arrival itself, not any one of the features riding on it.
 *   This is the same law the shared cell stream already uses for rock/shrub/tree
 *   (shaders/lib/vegReveal.glsl + SCATTER_V1.revealS): stamp the arrival second into
 *   the instance record and ramp the KEEP gate over it, so a late patch dithers in
 *   blade-by-blade in rank order instead of arriving whole.
 * Outputs: `uGrassRevealS` - the reveal window in seconds; 0 disables the ramp, and
 *   0 is what a live page and `?rk=REVEAL` get (shaders/grass/bladeReveal.glsl).
 * Invariants: the window is measured against `U.uTime`, the same clock the stream
 *   stamps (app/simClock.ts), so a freeze (freezeNow) cannot un-reveal a patch; the
 *   ramp multiplies the patch's SHARE, so a half-revealed patch draws the blades the
 *   distance fade would have drawn at that share - no new state, no alpha, no sort.
 * How to change safely: keep revealS >= 0.3 s. Under one frame of rebuild spacing
 *   (a rebuild is one walk step apart) the ramp is a formality; the pop it kills is
 *   a whole patch arriving at once, so anything under ~0.2 s is back to a switch.
 *   Real arm only for now: the live golden gate pins live's pixels at 0.000 %, and
 *   a live rollout of the reveal is the planner's call, not a default I flip. */
export const GRASS_REVEAL_V1 = {
  /** seconds a newly drawn patch takes to reach full share (0 = off) */
  revealS: 0.5
} as const;
