/* governorLever.ts - OAK4 Step H: the one render lever driven by the frame governor.
 * Purpose: turn the governor's screen-error scale into a multiplier on the pixel-rule shape
 *   bands. Over budget (scale < 1) the detailed tier hands over to the cheaper tier SOONER,
 *   so fewer near leaves pay for the 48-sample lobed outline. Under budget the bands are
 *   untouched. Both edges of a band scale together, so its fade keeps its width and the
 *   change is continuous — a tree crossing an edge dithers, it never pops (plan §5 H).
 * Inputs: a band [startM, endM] and the governor scale in [min, 1].
 * Outputs: the band moved inward by that scale.
 * Invariants: pure, deterministic; scale=1 is the identity; clamped to [min,1] so a bad
 *   governor value can never invert or explode a band. No species words (arch ratchet).
 * How to change safely: the floor `MIN_LEVER` lives here; nothing else multiplies bands. */
export const MIN_LEVER = 0.25;

/** Clamp a governor scale to the safe lever range. */
export function leverScale(scale: number, min = MIN_LEVER): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.max(min, Math.min(1, scale));
}

/** Move a shape band inward by the governor scale. Both edges scale together so the
 *  relative fade width is preserved and the transition stays continuous. */
export function scaleBand(startM: number, endM: number, scale: number, min = MIN_LEVER): [number, number] {
  const s = leverScale(scale, min);
  return [startM * s, endM * s];
}

/* The shipped lever does NOT move the lobe band edge: doing so drops the E2 single-tier fast
 * path and doubles vertex work (measured, D20). Instead, under load it keeps the fast path but
 * pins its one tier to the CHEAPER rounded (8-sample) shape instead of the 48-sample lobed one.
 * The two outlines are sub-pixel-identical inside the lobe band (E2), so this is invisible,
 * and only ONE tier draws either way. Hysteresis stops a scale sitting at the threshold from
 * flipping the shape every frame. */
export const CHEAP_ENTER = 0.9;  // scale below this -> pin the cheap rounded tier
export const CHEAP_LEAVE = 0.98; // scale above this -> restore the full lobed tier

/** Next value of the "pin cheap tier" flag. `prev` is last frame's flag. */
export function cheapTier(prev: boolean, scale: number): boolean {
  const s = leverScale(scale);
  return prev ? s < CHEAP_LEAVE : s < CHEAP_ENTER;
}
