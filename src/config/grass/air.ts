/* config/grass/air.ts - the aerial fade (docs/realism/R2_FIX.md FIX.1, planner 04:15).
 *
 * Purpose: the cards, the blades and the parallax ground shell are all built for the
 *   10-40 m EYE-LEVEL seam. From a plane they are wrong: crossed quads read as 1-2 px
 *   bright dashes over a near-black sward, and the shell's outer band (a fixed 70-82 m
 *   sphere around the eye, groundShell.glsl) reads as a hard-edged lighter DISC under
 *   the camera. Above this height nothing is geometry: the ground and its stand-in
 *   carry the field, wearing the card atlas mean so the aerial luminance lands on
 *   live's (the gate is real/live 0.85-1.05 at aer1/aer2/aer3).
 * Outputs: `uAir = smoothstep(nearM, farM, cameraY - groundY at the camera xz)`.
 * Invariants: 0 at eye level - the fade is a no-op for every walking plate, which is
 *   what pins the c1/h1/f1/m1/tt1 gate ("plates unchanged within 0.5 %"). Real mode
 *   only: live never compiles the terms this multiplies, so golden stays 0.000 %.
 *   `?rk=AIR` pins it to 0 for the before/after pair.
 * How to change safely: nearM must stay above the tallest walking camera (the fade is
 *   measured from the GROUND, not from sea level, so a hill does not trigger it), and
 *   the span nearM..farM must stay >= 20 % of the largest radius it switches off, or
 *   the fade itself becomes the pop the no-sudden-pop rule forbids. */
export const AIR_FADE_V1 = {
  /** camera metres above the ground where the fade starts (eye level stays eye level) */
  nearM: 6.0,
  /** ...and where it ends: above this no card, no blade and no shell draws */
  farM: 30.0
} as const;
