/* airFade.ts - publish the aerial fade `uAir` (docs/realism/R2_FIX.md FIX.1).
 *
 * Purpose: one number that says "we are flying": 0 at eye level, 1 above AIR_FADE_V1
 *   .farM metres of ground. The card keep, the blade share, the parallax ground shell
 *   and the canopy stand-in all read the SAME uniform, so at altitude the field is
 *   carried by the ground alone and nothing is geometry - which is the only way the
 *   crossed quads stop reading as 1-2 px dashes and the shell's fixed 70-82 m sphere
 *   stops reading as a hard disc under the camera.
 * Inputs: the camera Y and the terrain height under the camera (the walk keeps that
 *   number for the eye-height already; `heightAt` is the same sampler).
 * Outputs: `U.uAir` (this module's object, shared BY REFERENCE with every material
 *   that spreads `...U`, so one write per frame reaches the blade, card and ground
 *   programs) and the pure `airFadeAt()` the unit test pins.
 * Invariants: the writer is the clump card system, which exists in real mode only -
 *   on a live page uAir stays 0 and the shaders that read it are inside
 *   `#ifdef REAL_CARDS`, so live compiles them out and golden stays byte-identical.
 *   `?rk=AIR` pins the value to 0: the same plate as before FIX.1, which is what the
 *   before/after pair needs.
 * How to change safely: one writer only (the card system's update). Do not read the
 *   camera height per material - the value is a world fact, not a shading fact. */
import { AIR_FADE_V1 } from '../../config/grass/air';
import { smoothstep } from '../../core/math';
import { realGroupArmed } from './realDefines';

/** The fade for a camera at `camY` over ground at `groundY`, before the kill arm.
 * Pure and Node-tested: FIX.1's gate is that this is exactly 0 at eye level. */
export function airFadeAt(camY: number, groundY: number): number {
  return smoothstep(AIR_FADE_V1.nearM, AIR_FADE_V1.farM, camY - groundY);
}

/** The shared uniform object. Spread into `U` once; materials alias it. */
export const uAir = { value: 0 };

/** One call per frame, from the system that owns both numbers. */
export function updateAirFade(camY: number, groundY: number): void {
  uAir.value = realGroupArmed('AIR') && Number.isFinite(camY) && Number.isFinite(groundY)
    ? airFadeAt(camY, groundY)
    : 0;
}
