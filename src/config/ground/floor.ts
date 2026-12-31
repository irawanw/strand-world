/* floor.ts - R3 CP3.2 (docs/realism/R3_ground.md): the THATCH FLOOR under the sward.
 *
 * What the eye finds between the blades is not a painted green: in a real meadow the gap
 * is last year's dead material - thatch - lying under the living sward. CP3.1 put the
 * `meadow_thatch` scan (brown_mud_leaves_01, 101,84,51 sRGB) in the material table with a
 * preference that lets it WIN the splat in exactly those tiles, and this group spends it:
 * the floor colour `groundGrassFloorCol` paints (the blade mean) is pulled toward the
 * ground's own resolved albedo - where thatch won, that IS the thatch fetch at this pixel -
 * and the scan's own AO (the packed `srao` .g channel, blended with the splat weights)
 * deepens the hollows of that grain instead of leaving a flat wash.
 *
 * Two numbers, both identities at 0:
 *   thatchMix - blend weight from the blade-mean floor onto the winning layer's albedo.
 *               0.65, not 1: the blade mean still carries the dryness field (`gapDry`) and
 *               the macro brightness swing, which the scan alone does not know.
 *   floorAoK  - how much of the scan's AO multiplies the floor. 0.5, because the same AO
 *               already rides the ground's own shading through `go.sr`; this is the extra
 *               cavity depth CP3.2's pass gate asks for (gap box p2 < 20).
 *
 * OFF arm (0, 0) = the live page, and the live SHADER carries neither the uniform nor the
 * term: the code is inside `#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)`, so a
 * live URL compiles the pre-CP3.2 program byte for byte (the golden gate is the proof).
 * `?rk=GROUND` is the attribution arm - the first shader term that define has ever owned
 * (RL3.1 found it was a dead kill), so a gap box that reads 0.000 against `?real=1` means
 * the define did not reach the program, not that the term is inert.
 *
 * How to change safely: one line here, and re-measure the m1 gap box (`tools/plate_stats.py`
 * on the box `?dbg=1` shows `meadow_thatch` winning with sparse blades): G/R must stay in
 * 1.05-1.2 and p2 under 20, and the near blade box p50 must stay within 3 of the CP2.5 value
 * - the floor is what shows BETWEEN blades, never the blades themselves. */

/** CP3.2's two numbers (unitless multipliers). */
export interface GroundFloorTuning {
  /** Blend weight of the winning scan onto the blade-mean floor colour. 0 = off. */
  readonly thatchMix: number;
  /** Share of the scan's packed AO that multiplies the floor colour. 0 = off. */
  readonly floorAoK: number;
}

/** REAL (`?real=1`). `floorAoK` is the brief's 0.5; `thatchMix` is the brief's 0.65 MOVED to
 * 0.85, and the measurement is why (m1, the gap box 384,200,160,100 - 85.5 % of its pixels
 * are `meadow_thatch` under `?dbg=1` - gap pixels only, one boot per arm):
 *
 * | arm | gap mean rgb | gap G/R | gap p2 | gap lum std |
 * | --- | --- | --- | --- | --- |
 * | `?rk=GROUND` (the pre-CP3.2 floor) | 23.0, 47.0, 10.2 | **2.041** | 1.5 | 19.0 |
 * | `?real=1` at thatchMix 0.65 | 30.8, 40.5, 10.1 | **1.315** | 1.4 | 18.0 |
 *
 * The pass gate is G/R 1.05-1.2, and 0.65 lands at 1.315: the mix is linear in `k`, so the
 * two rows solve for the two unknowns - the lit thatch scan this term mixes TOWARD reads
 * G/R 1.057 and the blade mean it replaces reads 2.041. `k` = 0.85 puts the gap at 1.16,
 * inside the band, and still leaves 15 % of the blade mean in the floor, which is what keeps
 * the dryness field (`gapDry`) and the macro swing the scan does not know. 1.0 would be the
 * scan alone and the brief's own reason for not shipping it. Re-measure after any change to
 * the blade palette or the thatch scan: both numbers above are inputs to this one. */
/* RL2.13d (planner 06:14) took the NEAR mix 0.85 -> 0.35: the u3crisp gap is the same term
 * seen far, and at 0.85 its darkest quartile reads G/R 1.115 (brown) against live's 3.341
 * (green). The mix is linear in k, so 0.35 puts it near 1.7. This SPENDS the CP3.2 pass gate
 * (gap G/R 1.05-1.2) on purpose: RL2.13's look rule - the gap between blades must read green
 * - wins, and the m1 box is where the 1.05-1.2 band was set. */
export const GROUND_FLOOR_REAL: GroundFloorTuning = { thatchMix: 0.35, floorAoK: 0.5 };

/** LIVE: the identity. The shipped look has no thatch row in the table at all, and the
 * term is not compiled there - this object exists so the OFF arm is a number, not a
 * missing branch. */
export const GROUND_FLOOR_OFF: GroundFloorTuning = { thatchMix: 0, floorAoK: 0 };

/** The whole R3 ground group as it hangs off REAL_V1. */
export interface GroundTuning {
  readonly floor: GroundFloorTuning;
}

export const GROUND_V1_REAL: GroundTuning = { floor: GROUND_FLOOR_REAL };
