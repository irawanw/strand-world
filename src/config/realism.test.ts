/* realism.test.ts - the realism flag's contract (docs/realism/README.md 5, R0 CP0.1).
 * What it guards: the mode is OFF by default and stays off until R10, the URL parser says
 * null (not false) when the key is absent so the config default wins, and the worker hand-off
 * (`armReal`) is the only way a page without a window can be armed. Every later phase appends
 * its group to the OFF-value table below - that table is what stops a feature from shipping
 * with its ON value by accident, which would move live pixels. */
import { describe, expect, it } from 'vitest';
import { realQueryFrom } from './habitatLabQuery';
import { PLAYER_V1 } from './player';
import { REAL_V1, armReal, realOn, tree3dDefault, type RealismTuning } from './realism';

/** Every group's shipped value, by hand. A new group adds a line HERE and in realism.ts in
 * the same commit; the deep equality below is what makes a silent flip impossible. */
const OFF_VALUES: RealismTuning = {
  enabled: false,
  macro: { eyeMaxM: 0.95, eyeMinOffM: 1.3, easeS: 0.5 },
  shadow: {
    // CP1.3 APPROVED (planner 10:01): `enabled` and `casters.rock` are the REAL-MODE values -
    // the shading compiles under `?real=1` and the stones cast. A live page still gets
    // nothing, because `realDefines` asks `realOn()` first and `enabled` (the MODE switch,
    // above) is still false. Every other field of this group keeps its OFF/identity value.
    enabled: true, splitM: [10, 40, 160], sizePx: [2048, 2048, 1024], casterMarginM: 80,
    farShade: { mode: 'real', halfM: 1024, px: 4096, depthPx: 4096, planeSeg: 256,
      rebakeMoveM: 256, rebakeSunDeg: 0.5, edgeFade: 0.15,
      minSunY: 0.08, maxStretch: 6, edge: 0.6 },
    vistaShade: { halfM: 8192, px: 4096, minPx: 1.5, strength: 1, blend: 0.5 },
    // CP1.4b (planner 14:08): the two far cascades alternate frames. Real-mode only - a live
    // page builds no target and runs no pass - so no live pixel can move.
    staggerFar: true,
    normalBiasTexels: 2.5, depthBias: 0.0003, blendBandM: 2, farFadeM: 30, sunMinY: 0.06,
    // RP1 (planner RP1 brief): strength 1 -> 0.5 - the real-mode shading is HALF the cascade
    // term ("shadow rgiht now also too dark it should probably just shading"). Real-mode only:
    // the term compiles under REAL_SHADOW, so live never reads it.
    // TE2: 0.5 -> 0.8 ("shadow need more darker than currently").
    strength: 0.8, pcf: 5, vegPcf: 1,
    // CP1.4 (planner 13:01): tree and bush join the casters; impostor/palm are CP1.5.
    casters: { rock: true, tree: true, impostor: true, bush: true, palm: true,
      forb: true, stone: false }
  },
  /* CP1.7's sward cavity moved into `grass.light.cavity` with CP2.5 (planner d1bffc7:
   * "the `sward` group of CP1.7 moves here unchanged (one owner)"), so the mirror below
   * carries the same five numbers under `grass` - same rule as `shadow.enabled` above: a
   * live page never reads them (the grass materials ask `realGroupArmed('SWARD')` first and
   * fall back to the kind's own `rootAo`, `bladeAmbientUp` and the 0.35/0.85 pair), so the
   * live pixels stay where they are and the golden gate still holds. */
  // CP1.8 (planner 16:13): the skyline bake. `enabled` stays false (CP1.9 parked: this
  // DEM never crosses the SUN), CP1.9s reads the same textures for the sky-visibility
  // ambient. In live mode the bake never runs at all, so this block changes no live pixel.
  horizon: {
    enabled: false, skyAo: 0, steps: 40, firstStepM: 16, stepGrowth: 1.12, maxDistM: 3000,
    softness: 0.04, strength: 0.9, eyeLiftM: 1.5, bakePx: 512
  },
  // CP1.10 (docs/realism/R1_light_shadow.md CP1.10): the post pass runs in REAL mode only.
  // `enabled: true` is not a live switch - `postArmed()` asks `realOn()` first (and
  // `?rk=POST` takes it back), so a live page builds no target, keeps ACESFilmicToneMapping
  // and its programs stay byte-identical: the golden gate is the proof. `exposure` 1 and the
  // identity bloom/grade numbers mean the curve itself is unchanged; only WHERE it runs moved.
  // CP1.11 built the bloom chain; CP1.11b ships it on with the two CP1.11 defects fixed:
  // `clampLinear` before the knee (no Inf, no NaN, the disc stays white) and a wider
  // cascade - the 13-tap down, the tent stepped in COARSE texels, five levels - so the
  // halo is round. `strength` is the weight of the whole glow, divided by `levels` in
  // the composite. `?rk=BLOOM` is the A/B switch.
  // CP1.12 fills `grade` (the analytic tone from SHADING s13) and adds the `light`
  // overlay. Neither is a live switch either: the composite never runs live, and
  // `lightFor()` hands the live rig plain LIGHT_V1 - `?rk=GRADE` and `?rk=LIGHT`
  // are the two arms that put the CP1.11b frame back.
  // The one LIVE-PATH number CP1.12 moved is `bloom.threshold` 1.0 -> 4.0: the old
  // value sat below the sky's own linear 2-8, so the whole sky bloomed and every
  // crown against it went cyan (+4.2 codes of mean on the sun1 crown box, +10.0 in
  // blue). At 4.0 that box is 0.0 codes from `rk=BLOOM` and the sun still carries a
  // 50 % contour of 68 px against its 8 px disc. It lives in REAL_V1, so live is
  // still untouched - the golden gate stays 0.000.
  post: {
    // 66544abf raised the WebGPU post exposure to 1.0 without updating this
    // mirror; FW0 restores the contract so `npm run check` is green again.
    enabled: true, hdr: true, msaaSamples: 4, exposure: 1.0,
    bloom: {
      enabled: true, threshold: 4.0, knee: 0.6, strength: 0.07,
      clampLinear: 64, levels: 5, radius: 1.0,
    },
    grade: { enabled: true, contrast: 1.0, saturation: 1.0, shadowTint: [0.84, 0.90, 1.16],
      shadowTintLo: 0.02, shadowTintHi: 0.09, highlightDesat: 0.0, greenHueDeg: -3 }
  },
  light: { sunIntensity: 2.6, hemiIntensity: 1.05, sunTintStrength: 0.6, ambientDay: 0x8aa8d8 },
  // R2.1 CP2.1 (docs/realism/R2_grass.md): the blade-shape group. Same rule as `sward`
  // above - the grass materials ask `realGroupArmed('SHAPE')` first and fall back to
  // GRASS_SHAPE_OFF (uArch = 0, uLodge.x = 0), where both added shader terms are exactly
  // 0, so a live blade is byte-identical by arithmetic and the golden gate still holds.
  grass: {
    shape: { arch: [0.08, 0.4], archLongBias: 0.5, lodgeShare: 0.14, lodgeDeg: [65, 88],
      lodgeLenK: 1.2, widthBellyAt: 0.35, widthRootK: 0.6, widthTipFrom: 0.78,
      widthTipK: 0.7, lenSpreadExp: 1.1, rowTipExp: 1.6, rowNearExtra: 0, rowMinRows: 6, tangentNormal: true },
    // R2 CP2.3/CP2.4: the blade albedo strip. `strength` is the group's switch -
    // 0 means the bake never runs AND nothing samples it, so the OFF arm is
    // bit-exact live. Four of these numbers reach the FRAME, not just the boot
    // bake: the two colours and their two gains, so they belong in the mirror.
    strip: { midribW: 0.08, midribLight: 1.12, veins: 4, veinDark: 0.9, veinW: 0.025,
      tipBrownFrom: 0.9, tipBrownRagged: 0.04, rootYellowTo: 0.3,
      // RP1 (planner RP1 brief): speckle 0.06 -> 0 - the per-column dots ("right now there is
      // like dot light random on grass"). Real-mode only: STRIP is armed via realGroupArmed.
      speckle: 0,
      strength: 1, tipBrown: [0.55, 0.42, 0.22], tipBrownK: 0.7,
      rootYellow: [1.05, 1.0, 0.85], rootYellowK: 1 },
    // R2 CP2.5 (docs/realism/R2_grass.md CP2.5): the sward's LIGHT as one group - the
    // transmission lobe, the tip sheen, and CP1.7's cavity moved in here unchanged.
    // `sheenGain` 0 and `transmitTint` [1,1,1] are the live arm's identities (GRASS_LIGHT_OFF);
    // the live `uBack` triple comes from the blade kind's own look, not from this file.
    light: { backLobeExp: 3.0, backGain: 0.9, backTipShare: 0.7,
      sheenGain: 0.12, sheenExp: 24, transmitTint: [0.9, 1.05, 0.6],
      // RL2.5c-1: `floorDark` 0.45 -> 1 (OFF) - the near-sward gate real/live >= 0.70 at h1
      // needed the whole floor term; the other four cavity numbers measured inert there.
      // RL2 FIX.2 step 1 kept it that way: the near-box floor p2 gate (5.6 at c1 real) did not
      // move for any cavity dial (rootAo 0.45 gave 5.5), so the record is unchanged.
      cavity: { rootAo: 0.3, densDark: 0.25, floorDark: 1.0, canopyUnderShadow: 0,
        ambientUpBias: 1.2 } },
    // RL2.4b (user 09:40 chose OLIVE from the CP2.4b proposal pair): the blade hue.
    color: { tintToward: [1.3, 0.985, 0.95], tintK: 1 },
    // RL2.8 CP2.8 + RL2.9a CP2.9a: the CLUMP CARD ATLAS and the hand-over. The
    // bake numbers change boot cost and texture size; the hand-over band (12/22/
    // 40/10 m) is what CP2.9a's cards and the blade cut read. `?rk=CARDS` skips
    // the bake AND the cut (uClumpAtlasCfg stays 0), so it is the identity twin.
    cards: { variants: 4, views: 2, cellPx: 256, atlasPx: 1024,
      patchWM: 0.6, heightMaxM: 0.9, bakeBudgetMs: 60,
      enabled: true, startM: 12, fullM: 22, endM: 40, endFadeM: 10,
      clumpsPerM2: 1.2, cardWM: 0.65, heightK: [0.8, 1.15], windK: 1.0 },
    // RL2 FIX.1c: the aerial albedo group. tips / k 1, measured 0.976 / 0.975 / 0.884
    // of live at aer2b / aer3b / aerDb; `mean` at k 1 is the FIX.1 look it replaces.
    aerial: { albedo: { source: 'tips', k: 1, live: [0.1135, 0.165, 0.0314] } }
  },
  /* R3 CP3.2 (docs/realism/R3_ground.md): the thatch floor under the sward. Same rule as
   * `sward`/`grass` above - the value is read only when `realGroupArmed('GROUND')`, and the
   * shader term AND its uniform sit inside `#if defined(REAL_GROUND) &&
   * !defined(KILL_REAL_GROUND)`, so a live page compiles the pre-CP3.2 program byte for
   * byte and the golden gate still proves it. */
  // thatchMix is the brief's 0.65 MOVED to 0.85 by the m1 gap-box measurement (floor.ts)
  ground: { floor: { thatchMix: 0.35, floorAoK: 0.5 } }
};

describe('realism mode (RL0.1)', () => {
  it('is off in the shipped config', () => {
    expect(REAL_V1.enabled).toBe(false);
  });

  it('the URL parser answers true, false, or null - never a default of its own', () => {
    expect(realQueryFrom('?real=1')).toBe(true);
    expect(realQueryFrom('?real=0')).toBe(false);
    expect(realQueryFrom('')).toBeNull();
    expect(realQueryFrom('?real=')).toBeNull();
    expect(realQueryFrom('?seed=7&real=1')).toBe(true);
    expect(realQueryFrom('?real=2')).toBeNull(); // anything else is the caller's default
  });

  it('armReal is the hand-off a worker and a test both use', () => {
    armReal(true);
    expect(realOn()).toBe(true);
    armReal(false);
    expect(realOn()).toBe(false);
  });

  it('RP1: tree3dDefault - real mode ships the mesh crown, live keeps the billboard', () => {
    armReal(false);
    expect(tree3dDefault(null)).toBe(false); // live default: the shipped billboard
    expect(tree3dDefault('1')).toBe(true); // the explicit arm works in any mode
    expect(tree3dDefault('0')).toBe(false);
    armReal(true);
    expect(tree3dDefault(null)).toBe(true); // the LOD fix only exists on the mesh path
    expect(tree3dDefault('0')).toBe(false); // the A/B arm stays one URL away
    armReal(false);
  });

  it('with no window and no hand-off the page is the shipped one', () => {
    // Node has no `window`, so realOn() falls through to REAL_V1.enabled. Armed false
    // above, which is also what a fresh page does; the assertion is the same either way.
    armReal(false);
    expect(realOn()).toBe(REAL_V1.enabled);
  });

  it('ships exactly the OFF-value table', () => {
    expect(REAL_V1).toEqual(OFF_VALUES);
  });

  it('puts the macro band clear of both stances', () => {
    // Crouched eye fully on, standing eye fully off, a real band between, never instant.
    expect(REAL_V1.macro.eyeMaxM).toBeGreaterThanOrEqual(PLAYER_V1.crouchEyeM);
    expect(REAL_V1.macro.eyeMinOffM).toBeLessThan(PLAYER_V1.eyeM);
    expect(REAL_V1.macro.eyeMaxM).toBeLessThan(REAL_V1.macro.eyeMinOffM);
    expect(REAL_V1.macro.easeS).toBeGreaterThan(0);
  });
});
