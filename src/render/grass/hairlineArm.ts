/* hairlineArm.ts - who turns the hairline blade on (RL2 FIX.2, docs/realism/R2_FIX.md step 2).
 *
 * Purpose: one line of policy, kept out of grassSystem.ts (whose length is ratcheted by
 *   tools/structure_check.mjs) and testable on its own: the REAL mode arms the hairline, the
 *   live page and `?rk=MINPX` do not.
 * Input: the URL (through realGroupArmed). Output: the `hair` flag `bladeLookFor` takes -
 *   1 = ship the look's number (config/grass/bladeDetail.ts `hairPx` 0.75, `hairFade` 0.5),
 *   0 = the identity, which is what makes live byte-identical (the frag opens the whole
 *   feature on `uHair.y > 0.0` and 0 keeps that branch shut).
 * Why the feature needs an arm at all: a blade 3-8 m away is under a pixel wide. The field
 *   already fattens it to the kind's `minPxWidth` floor (1.5 px) but that is a world-space
 *   guess, and an edge-on blade still lands under a pixel, where the density dither paints a
 *   dotted dash that crawls as the camera moves. The hairline draws such a blade solid and
 *   dims it by the share of the pixel it misses (`lit *= 1.0 - hair`), so the sward keeps the
 *   coverage it had and loses the flicker - the Ghost-of-Tsushima / HDRP "min screen width +
 *   coverage" answer, with the min width already in place.
 * How to change safely: keep this a pure function of the URL; the numbers live in
 *   config/grass/bladeDetail.ts, the shader contract in shaders/grass.frag.glsl, and both are
 *   pinned by src/config/grass/bladeDetail.test.ts. */
import { realGroupArmed } from '../shared/realDefines';

/** 1 when the hairline blade is in play, 0 for the identity (live, or `?rk=MINPX`). */
export function hairlineArm(): number {
  return realGroupArmed('MINPX') ? 1 : 0;
}
