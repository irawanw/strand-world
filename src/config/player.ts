/* player.ts - tunables for the P1.6 first-person rig.
 * Units: metres, seconds, degrees. Slope model: full speed up to
 * slowSlopeDeg, linear falloff to zero at slideSlopeDeg (you cannot walk
 * steeper than that - you slide instead). bobCyclesPerMetre sets head-bob
 * cadence from travelled distance so bob never depends on frame rate.
 * How to change safely: PLAYER_V1 is world-visible through shot determinism
 * (walk_path frames land at fixed sim steps); changes re-render every shot. */
export interface PlayerTuning {
  /** Eye height above the feet, metres. */
  eyeM: number;
  /** Eye height while crouched (key C), metres. */
  crouchEyeM: number;
  /** Eye height while creeping (key Z), metres. Not exactly 0: the camera needs a
   * few cm or the ground mesh cuts through the view on a slope. */
  creepEyeM: number;
  /** Crouch move speed as a share of walk/run speed. */
  crouchSpeedK: number;
  /** Creep move speed as a share of walk/run speed. */
  creepSpeedK: number;
  /** How fast the eye moves between stances, metres/second (never a jump cut). */
  stanceEaseMps: number;
  /** Camera near plane = eye height x this, capped at the App's 0.3 m and floored
   * at nearMinM, so it follows the eye with no pop. Standing stays at 0.3 m. */
  nearPerEyeM: number;
  nearMinM: number;
  walkSpeedMps: number;
  runSpeedMps: number;
  flySpeedMps: number;
  fastFlySpeedMps: number;
  gravityMps2: number;
  jumpSpeedMps: number;
  /** Walkable up to this slope, degrees. */
  slowSlopeDeg: number;
  /** Steeper than this: no uphill movement, slide downhill instead. */
  slideSlopeDeg: number;
  slideSpeedMps: number;
  /** How far below the ground step the camera may fall before gravity takes over. */
  groundSnapM: number;
  bobAmpM: number;
  bobCyclesPerMetre: number;
}

export const PLAYER_V1: PlayerTuning = {
  eyeM: 1.7,
  crouchEyeM: 0.85,
  creepEyeM: 0.12,
  crouchSpeedK: 0.45,
  creepSpeedK: 0.22,
  stanceEaseMps: 3,
  nearPerEyeM: 0.5,
  nearMinM: 0.05,
  walkSpeedMps: 4.5,
  runSpeedMps: 9,
  flySpeedMps: 60,
  fastFlySpeedMps: 300,
  gravityMps2: 24,
  jumpSpeedMps: 8,
  slowSlopeDeg: 20,
  slideSlopeDeg: 38,
  slideSpeedMps: 6,
  groundSnapM: 0.6,
  bobAmpM: 0.045,
  bobCyclesPerMetre: 1 / 1.5
};
