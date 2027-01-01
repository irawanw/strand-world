/* realism.ts - the realism mode (docs/realism/README.md section 5).
 * Purpose: every number of the realism build lives here, grouped per feature; the mode is
 * armed ONCE at boot from `?real=1` (or REAL_V1.enabled after R10) and never re-read, so a
 * page is one mode for its whole life (the trailMode.ts pattern). Features compile behind
 * REAL_<FEATURE> defines (render/shared/realDefines.ts); nothing here is read by a shader at
 * runtime as a branch.
 * Invariants: `enabled` false until R10; every group's shipped value is its OFF/identity
 * value until the planner flips it (realism.test.ts pins the table); workers get the flag
 * in their init message (armReal), never from a window they do not have. */
import { pageSearch } from '../core/pageSearch';
import { realQueryFrom } from './habitatLabQuery';
import {GRASS_SHAPE_REAL, GRASS_STRIP_REAL, type GrassTuning, GRASS_LIGHT_REAL, GRASS_COLOR_REAL, GRASS_CARDS_REAL} from './realismGrass';
import { GRASS_AERIAL_REAL } from './grass/aerial';
import { GROUND_V1_REAL, type GroundTuning } from './ground/floor';
import { urlParam } from '../core/urlQuery';

/** The MACRO state (docs/realism/R0_baseline.md CP0.4): how close the eye is to the ground,
 * eased, so parallax / DOF / near-density terms fade in when the player crouches instead of
 * switching on a line. The band is the no-pop rule written as numbers: between the two eye
 * heights the value eases, and `easeS` is how long the ease takes. */
export interface MacroTuning {
  /** Eye height at or below which the macro terms are fully on. Metres. Safe 0.6-1.2. */
  readonly eyeMaxM: number;
  /** Eye height at or above which they are fully off (the ease band). Metres. */
  readonly eyeMinOffM: number;
  /** Ease time between the two states, seconds (the no-pop rule). */
  readonly easeS: number;
}

/** The sun's shadow cascades (docs/realism/R1_light_shadow.md CP1.2, SHADING.md 4): three
 * orthographic depth maps over three slices of the view frustum. The split distances and the
 * map sizes are the only LOOK numbers; the biases are in texels so they follow the size. */
export interface ShadowTuning {
  /** Master for the cascade term. false = the chunk is not compiled (REAL_SHADOW absent). */
  readonly enabled: boolean;
  /** Far edge of cascades 0, 1, 2 in metres of view depth. Up = shadows further, coarser texels. */
  readonly splitM: readonly [number, number, number];
  /** Far crown shade: one baked top-down map past the cascade reach, in metres/px/counts. */
  readonly farShade: {
    readonly mode: 'real' | 'splat';
    readonly halfM: number; readonly px: number; readonly depthPx: number; readonly planeSeg: number;
    readonly rebakeMoveM: number; readonly rebakeSunDeg: number; readonly edgeFade: number;
    readonly minSunY: number; readonly maxStretch: number; readonly edge: number;
  };
  /** FLY CP1: world-anchored vista shade map under the near far-shade map (never recentres,
   *  rebakes only on a sun turn). halfM covers the world (16384 m); minPx clamps a small
   *  crown's splat radius so distant single trees stay a soft blob, not a dotted pixel;
   *  blend = fraction of the near half-square over which near detail crossfades to vista
   *  (wide enough that a near recentre changes detail, not a step). */
  readonly vistaShade: {
    readonly halfM: number; readonly px: number; readonly minPx: number; readonly strength: number;
    readonly blend: number;
  };
  /** Depth map size per cascade, texels. 2048 = ~1 cm texels at 10 m. */
  readonly sizePx: readonly [number, number, number];
  /** RL1.4 CP1.4b: c1 and c2 redraw on ALTERNATE frames, c0 every frame. false = all three
   * every frame, which is what CP1.4 shipped (2.22 ms at f1 against a 1.6 ms term). A
   * skipped cascade also skips its own FIT, so a map and the matrix that looks it up are
   * always from the same frame - that pairing, not the skip, is what stops a swim. */
  readonly staggerFar: boolean;
  /** How far the ortho camera is pulled toward the sun past the slice sphere, metres: tall
   * casters uphill (trees 20 m, a ridge) must be inside the near plane. Safe 40-150. */
  readonly casterMarginM: number;
  /** Normal-offset bias in TEXELS of the cascade (scales with cascade): kills acne. Safe 0.8-3. */
  readonly normalBiasTexels: number;
  /** Constant depth bias in [0,1] depth units. Safe 0.0002-0.002. Too high = peter-panning. */
  readonly depthBias: number;
  /** Width of the crossfade between cascades, metres. Safe 1-4. */
  readonly blendBandM: number;
  /** Shadows fade to lit over the last metres of cascade 2. */
  readonly farFadeM: number;
  /** Below this sun.y the strength ramps to 0 (grazing light = acne and useless maps). */
  readonly sunMinY: number;
  /** 1 = full shadow on the key (the hemisphere ambient still lights the shade). */
  readonly strength: number;
  /** PCF taps: 1 (hardware 2x2 only) or 5 (centre + 4 diagonals). */
  readonly pcf: 1 | 5;
  /** RL1.6 CP1.6: taps for the vegetation receive (grass at the root, forb and head key).
   * One, because a blade's lookup runs per blade VERTEX; see the value's comment. */
  readonly vegPcf: 1 | 5;
  /** Which systems cast; each flips on in its own checkpoint. */
  readonly casters: { readonly rock: boolean; readonly tree: boolean; readonly impostor: boolean;
    readonly bush: boolean; readonly palm: boolean; readonly forb: boolean; readonly stone: boolean; };
}

/* CP1.7's sward cavity MOVED (CP2.5, planner d1bffc7): it is `REAL_V1.grass.light.cavity`
 * now, in ./realismGrass.ts, one group with the transmission lobe and the tip sheen it has
 * to be balanced against. Same five numbers, same values, same `?rk=SWARD` switch. */

/** CP1.8 - the horizon map: the skyline's tangent baked from the DEM at boot. */
export interface HorizonTuning {
  /** CP1.9 turns the SHADING on with this; CP1.8 only bakes the map and shows it in
   * `?dbg=63`, so the shipped look does not move yet. */
  readonly enabled: boolean;
  /** CP1.9s (ADOPT_PETALWAKE C): how much of the SKY the same eight tangents take off
   * the hemisphere ambient - 0 off, 1 full, in between a partial fall-off. The sun key
   * is never touched. It needs no bake of its own: it reads the CP1.8 textures. Unlike
   * `enabled` (CP1.9 parked: this DEM never blocks the SUN at the gate hours) a hollow
   * loses sky at any hour, so this is the use the map has today. At the world's deepest
   * point (largest skyline tangent anywhere 0.178, ADOPT_PETALWAKE note at CP1.9) the
   * mean sine is 0.176, so 0.8 still leaves a hollow 86 % of its ambient. */
  readonly skyAo: number;
  /** Ray-march samples per azimuth. More = a sharper near skyline; cost is linear. */
  readonly steps: number;
  /** First sample distance (m). Inside this the ground you stand on is not skyline. */
  readonly firstStepM: number;
  /** Geometric growth of the step: the near field is sampled fine, the far field coarse. */
  readonly stepGrowth: number;
  /** Beyond this (m) a ridge is below the map's resolution anyway - stop marching. */
  readonly maxDistM: number;
  /** Half-width of the terminator, in tangent units: 0.04 = a hard-ish ridge line. */
  readonly softness: number;
  /** How much of the missing sun the skyline actually takes (1 = all of it). */
  readonly strength: number;
  /** Eye height above the local ground (m): how far you can see into a hollow. */
  readonly eyeLiftM: number;
  /** Texels per side per target (two targets, four azimuths each). The field varies on
   * kilometre scales, so this is a cost knob, not a look knob: 512 = 32 m per texel. */
  readonly bakePx: number;
}

/** CP1.10 - the post pass: the scene renders into a half-float target and ONE
 * composite applies exposure, ACES and sRGB to the canvas. `bloom` (CP1.11/11b)
 * and `grade` (CP1.12) are filled; both still mix out to the CP1.10 frame when
 * killed, and the live path never builds the target at all. */
export interface PostTuning {
  readonly enabled: boolean;
  /** Scene target type: half float keeps highlights for bloom and ACES. */
  readonly hdr: boolean;
  /** Multisample count of the scene target (0 off). Replaces the canvas MSAA. */
  readonly msaaSamples: 0 | 2 | 4;
  /** Multiplies the rig's uExposure in the composite. 1 = unchanged. */
  readonly exposure: number;
  readonly bloom: {
    readonly enabled: boolean; readonly threshold: number; readonly knee: number;
    readonly strength: number;
    /** Prefilter input ceiling in linear units: no Inf and therefore no NaN ever
     * enters the chain; the sun still blooms because this is far above threshold. */
    readonly clampLinear: number;
    /** Chain depth: level i is 1/2^(i+1) of the scene, and the composite divides
     * the accumulated glow by it so more levels do not mean more glow. */
    readonly levels: 2 | 3 | 4 | 5;
    /** Up-sample tent radius in COARSE texels (the level being read). */
    readonly radius: number;
  };
  /** CP1.12 - the analytic grade (SHADING.md s13), applied in the composite after
   * bloom and before exposure/ACES, on LINEAR scene values. `?rk=GRADE` mixes it
   * out, which puts the frame back on CP1.11b byte for byte. */
  readonly grade: {
    readonly enabled: boolean;
    /** Pivot contrast about 0.18 LINEAR (1 = unchanged). Moves p2/p50/p98 together. */
    readonly contrast: number;
    /** Saturation toward luma (1 = unchanged). Moves the c1 sward's G/R band. */
    readonly saturation: number;
    /** The colour the sky gives a shadow. B above G is what the cool-shade gate
     * asks for (shade B/G >= lit B/G + 0.05). Measured on f1: a grass shadow is
     * bounce-lit, so it starts WARMER than the lit sward (B/G 0.42 against 0.47)
     * and needs a real push, not a nudge. */
    readonly shadowTint: readonly [number, number, number];
    /** The tint window in LINEAR luma (full tint at or under `shadowTintLo`, none
     * at or over `shadowTintHi`). CP1.12 measured why these are knobs: with the
     * SHADING s13 window (0.0-0.25) the LIT sward sits 54 % inside it, so the tint
     * cools both sides and no value could separate shade from lit grass. */
    readonly shadowTintLo: number;
    readonly shadowTintHi: number;
    /** How much the highlights (luma 0.6 -> 1.5) give back toward grey. */
    readonly highlightDesat: number;
    /** Green axis rotation about grey, degrees. The rotation is right-handed about
     * (1,1,1) with `cross(k, c)`, so POSITIVE moves green toward cyan and the
     * shipped NEGATIVE takes a degree of acid out of the sward toward yellow -
     * which is also the direction that lowers G/R into its 1.20-1.40 band. */
    readonly greenHueDeg: number;
  };
}

/** CP1.12 - the real-mode key/fill overlay on `LIGHT_V1`, applied ONCE at boot by
 * `light.ts lightFor()` when `realOn()`. A subset by name, so the overlay cannot
 * quietly reach fog or exposure: those are live-mode knobs and this object must
 * never be able to move them. */
export interface LightOverlayTuning {
  /** Direct sun multiplier (LIGHT_V1 is 2.2; the sweep arm that wins the shade
   * gate is the shipped value). */
  readonly sunIntensity: number;
  /** Hemisphere fill. The one knob that lifts a cast shadow, because a shadow has
   * nothing but the sky in it - which is also why raising it washes the sward. */
  readonly hemiIntensity: number;
  /** How much of the atmospheric hue the sun keeps (LIGHT_V1 is 0.75). */
  readonly sunTintStrength: number;
  /** CP1.12b: the LINEAR hex that fills the shade (LIGHT_COLORS.ambientDay is the live
   * value, 0x9db2c8, B/G 1.12). A cast shadow has nothing in it but this colour, so
   * this - not the grade - is where the refs' blue shadows come from: the lit grass is
   * lit by the sun and barely sees it, while the shade's whole B/G is this number.
   * Applied by `light.ts lightColorsFor()`, which is the only reader, so live keeps
   * `LIGHT_COLORS` and the golden gate stays closed. */
  readonly ambientDay: number;
}

export interface RealismTuning {
  /** The master switch: false = the live game, byte-identical. */
  readonly enabled: boolean;
  /** R0.4: the crouch-proximity state. No shader reads it until R3/R9 behind their defines. */
  readonly macro: MacroTuning;
  /** R1.2: the sun's depth passes. CP1.2 builds them in real mode; nothing samples them
   * until CP1.3, so they cost three clears and change no pixel. */
  readonly shadow: ShadowTuning;
  /** CP1.8: the horizon map bake. `enabled` (the sun-shade use) is parked; CP1.9s uses
   * the same textures for the sky-visibility ambient, so `skyAo` runs the bake too. */
  readonly horizon: HorizonTuning;
  /** CP1.10: the post pass. Real mode only (`?rk=POST` puts the frame back on the
   * per-material curve); live never builds the target, so its programs are untouched. */
  readonly post: PostTuning;
  /** CP1.12: the key/fill overlay on LIGHT_V1, applied once at boot by
   * `light.ts lightFor()` when `realOn()` (`?rk=LIGHT` puts the live rig back).
   * Live reads LIGHT_V1 directly, so the golden gate is untouched. */
  readonly light: LightOverlayTuning;
  /** R2.1: blade shape. Geometry only, valued in real mode; `?rk=SHAPE` puts the
   * live blade back exactly (it is a VALUE arm, so the define alone cannot kill it). */
  readonly grass: GrassTuning;
  /** R3 CP3.2: the ground material's own real-mode groups. `ground.floor` is the thatch
   * floor under the sward; `?rk=GROUND` is its arm and the first term `KILL_REAL_GROUND`
   * has ever owned (RL3.1 found the kill existed but no shader read it). Live compiles the
   * uniform out of the program entirely, so the shipped golden gate is untouched. */
  readonly ground: GroundTuning;
  // Phase groups are appended by their first checkpoint (R0.4 macro, R1.2 shadow, ...).
}

export const REAL_V1: RealismTuning = {
  enabled:false,
  // crouchEyeM is 0.85 and the standing eye 1.7, so the shipped band sits clear of both:
  // fully on when crouched, fully off standing, easing in between.
  macro: { eyeMaxM: 0.95, eyeMinOffM: 1.3, easeS: 0.5 },
  // CP1.3 approved values (planner 10:01, docs/realism/R1_light_shadow.md CP1.3): `enabled`
  // and `casters.rock` are the REAL-MODE values - the shading compiles under `?real=1` and
  // the stones cast. A live page still gets nothing: `realDefines` returns `{}` unless
  // `realOn()`, and `realOn()` is false while `REAL_V1.enabled` (the MODE switch, above) is
  // false. The rest of the group stays at its OFF/identity value until the planner approves
  // it; the passes still exist in real mode only (shadowPassesOn).
  shadow: {
    enabled: true, splitM: [10, 40, 160], sizePx: [2048, 2048, 1024], casterMarginM: 80,
    /** Far crown shade (PLAN_FAR_SHADE): one splatted top-down map past the cascade reach. */
    farShade: { mode: 'real', halfM: 1024, px: 4096, depthPx: 4096, planeSeg: 256,
      rebakeMoveM: 256, rebakeSunDeg: 0.5, edgeFade: 0.15,
      minSunY: 0.08, maxStretch: 6, edge: 0.6 },
    // FLY CP1 (user 12-19): the near map recentres on a 256 m walk and a band of far crowns
    // popped from unshaded to shaded in one frame. The vista map is world-anchored (centre
    // 0,0, halfM = 8192 = worldSizeM/2, 4 m/px) and baked once at boot / on a sun turn.
    vistaShade: { halfM: 8192, px: 4096, minPx: 1.5, strength: 1, blend: 0.5 },
    // CP1.4b (planner 14:08): half the far pass at half rate - c1 (10-40 m) draws on even
    // frames, c2 (40-160 m) on odd ones, c0 every frame, and frame 0 draws all three so no
    // map is ever sampled before its first draw. `?rk=STAGGER` is the attribution arm.
    staggerFar: true,
    // CP1.3c: 1.5/0.0006 gave per-pixel acne over the far cascade (0.42 m texel) - the 5-tap
    // fetch landed exactly on the caster's own depth. More slide along the normal, less push
    // into depth: the penumbra cost is one texel of slide, the acne cost was the whole field.
    normalBiasTexels: 2.5, depthBias: 0.0003, blendBandM: 2, farFadeM: 30, sunMinY: 0.06,
    /* RP1 (planner RP1 brief; user 23:10): the cascade term ships at HALF strength.
     * "shadow rgiht now also too dark it should probably just shading"
     * This is the SHADED half only — the three maps, their biases, the
     * splits and the stagger are untouched, and `?rk=SHADOW` still puts the unshadowed plate
     * up. The hemisphere ambient fills the shade, so 0.5 reads as a soft key rather than mud;
     * TE2 -> 0.8: "shadow need more darker than currently" (pairs in review/te2/shadow_*). */
    strength: 0.8, pcf: 5,
    // CP1.6: the sward and the flowers take ONE tap. A blade's fetch runs in the vertex shader
    // once per blade VERTEX (343 k blades at c1), and the five-tap kernel there measured
    // +0.62 ms on the main pass - four times the 0.3 ms the checkpoint is allowed.
    vegPcf: 1,
    // CP1.4 (planner 13:01): the crowns and the shrubs cast. CP1.5 (planner 14:30) moved the
    // mesh tree and the shrub into ALL three splits (a tree at 40-80 m cast nothing and its
    // shadow popped at the 40 m seam) and turned on the two flags CP1.4 left for it: the baked
    // billboard, into c1+c2 only because it only exists past 80 m, and the palms, both lods.
    // `stone` is the P3c 3D stones, still parked.
    casters: { rock: true, tree: true, impostor: true, bush: true, palm: true,
      forb: true, stone: false }
  },
  // CP1.8 (planner 16:13 brief, verbatim block + `bakePx`): the skyline baked from the DEM.
  // `enabled` stays false until CP1.9 wires the shading - the bake itself runs on the
  // `?rk=HORIZON` arm alone, because the dbg view has to have something to show.
  horizon: {
    // CP1.9t (planner 23:14): PARKED at 0, code kept. CP1.9s measured the term on the
    // live field and it is a negative: the whole h1 frame moves 1.08 codes, the painted
    // map spans 2.6 codes (visibility 0.872-0.884) so the deepest hollow on this DEM
    // (1330,360) loses 1.35 codes against the brief's 3-12, and it costs +0.210 ms of
    // `main` - every ON rep slower than every OFF rep. An 86 m DEM has no skyline to
    // march. `horizonCompiled()` reads this value, so 0 also stops the boot bake again.
    enabled: false, skyAo: 0, steps: 40, firstStepM: 16, stepGrowth: 1.12, maxDistM: 3000,
    softness: 0.04, strength: 0.9, eyeLiftM: 1.5, bakePx: 512
  },
  // CP1.10 (docs/realism/R1_light_shadow.md CP1.10). The brief's block says `enabled: false`,
  // which would leave the pass unbuildable from any URL and make its own Measure step - live vs
  // real with ONLY post on - impossible to run: `?rk=POST` can only take a pass AWAY (flagged
  // to the planner in the CP1.10 report). So the shipped value is true, real-mode-only:
  // `postArmed()` is `realOn() && enabled && !rk=POST`, live never builds the target, and the
  // golden gate (live, `?real` absent) still proves the byte-identity.
  // CP1.11 built the bloom chain; CP1.11b makes it shippable. It ships ON (`?rk=BLOOM` is the
  // A/B switch, and `?rk=` can only take a pass away, so a false flag would make the chain
  // unmeasurable on the deployed preview). `threshold` 1.0 is linear-light, i.e. above display
  // white (white is 0.2131 here), so the sward cannot leak into the halo. `knee` is the soft
  // ramp width in the same units. `strength` is the weight the composite adds the chain back
  // with, divided by `levels` because the additive up chain sums one term per level - five
  // levels must not mean five times the glow. `clampLinear` is what keeps the sun out of
  // half-float overflow: min() before the knee, so no Inf enters, no NaN leaves, and the disc
  // stays white instead of printing black (CP1.11's failure). `levels` 5 reaches 1/32 so the
  // halo is wide; `radius` 1.0 is the up-pass tent's step in COARSE texels - at 1/Destination
  // the taps straddle the coarse texel borders and every halo in the frame is a square.
  post: {
    enabled: true, hdr: true, msaaSamples: 4, exposure: 1.0,
    // CP1.12: threshold 1.0 sat BELOW the sky's linear 2-8, so the whole sky
    // bloomed and painted every crown against it cyan. The sweep on sun1 (crown
    // box 1300,100,120,80 against open sky): at 1.0 the crown's mean sits +4.2
    // codes above `rk=BLOOM`, at 4.0 and 8.0 it is 0.0 - the sky stops blooming.
    // 4.0 is the LOWEST such value, and the sun still carries a halo there: the
    // 50 % contour of the lift over the local sky is 68 px against an 8 px disc
    // (8.6x, gate 1.5x), because the halo comes from the disc, not from the sky.
    bloom: {
      enabled: true, threshold: 4.0, knee: 0.6, strength: 0.07,
      clampLinear: 64, levels: 5, radius: 1.0,
    },
    // CP1.12: the reference tone, in the composite after bloom, before
    // exposure/ACES, on LINEAR values. `greenHueDeg` -3 stays: it moves the HUE
    // toward leaf-green and costs no colour, so it keeps G/R in its 1.20-1.40
    // band without dimming anything.
    // CP1.12b (planner 22:00, reviewing the shipped cp112 plates) took the other
    // two colour knobs OUT, because they hit exactly what the keep-the-colour rule
    // protects: `saturation` 0.90 and `highlightDesat` 0.15 remove colour from the
    // BRIGHTEST, most saturated pixels first, which is the dandelion - c1's flowers
    // went yellow -> cream (measured: flowerBox saturation fell, see the LEDGER row)
    // while the sward's p50 stayed high, so they bought nothing and cost the one
    // thing R1 is not allowed to spend. RL2.13b took `contrast` 1.16 -> 1.05: a pivot about
    // 0.18 LINEAR deepens p2 while p50 comes down, and on a sward whose blades are NARROWER
    // than a pixel that deepening is what the eye calls crisp (tools/hf_box.py: 0.356 at
    // 1.16, 0.304 with the grade off, against 0.284 live - the grade owns the gap).
    grade: {
      // CP1.13 (planner 00:20): saturation back to 1.0. CP1.12b measured the conflict -
      // at 1.0 the c1 sward G/R leaves the 1.20-1.40 band (1.54), at 0.9 the dandelions
      // lose 12.4 % of their colour - and the planner chose the flowers: the
      // keep-the-colour rule wins, and the sward's green ratio is the BLADE ALBEDO's job,
      // moved to R2 CP2.3 (the blade albedo strip).
      enabled: true, contrast: 1.0, saturation: 1.0, shadowTint: [0.84, 0.90, 1.16],
      shadowTintLo: 0.02, shadowTintHi: 0.09,
      highlightDesat: 0.0, greenHueDeg: -3,
    },
  },
  // CP1.12: the key/fill overlay, chosen from the 2x3 sweep (sun x hemi) shot on
  // c1, f1 and h1 in ONE session on ONE build - not by eye. hemi 0.8 is the shade
  // lift: a cast shadow holds nothing but the sky, so it is the only term that
  // raises a shadow's p50 (f1 shade p50 28.7 -> 54.9), and it is also what washes
  // the sward (c1 p50 96.2 -> 112.6), which is why the pair is gated together.
  // sun 2.6 is the brief's own value and it is what keeps the shade/lit ratio
  // mid-band (0.501) instead of at the ceiling. `sunTintStrength` 0.6 keeps more
  // white in the key than the live rig's 0.75, because the grade already cools the
  // shade and a deep-orange key on top of it reads as a sepia filter.
  // CP1.12b: `ambientDay` is the cool-shade lever, picked from the 3x3 sweep
  // (exposure x ambientDay) on c1/f1/h1 in ONE session on ONE build. The two
  // candidates that beat today's 0x9db2c8 on the f1 shade B/G gate are 0x8aa8d8
  // (B/G 1.21) and 0x7c9ee0 (1.33); the sweep row that wins the whole table is
  // what ships, so this line is the arm, not a taste call.
  light: { sunIntensity: 2.6, hemiIntensity: 1.05, sunTintStrength: 0.6, ambientDay: 0x8aa8d8 },
  // R2.1: the blade-shape group lives in ./realismGrass.ts (this file is at the
  // structure cap); `?rk=SHAPE` swaps it for GRASS_SHAPE_OFF, `?rk=STRIP` the
  // blade albedo strip for GRASS_STRIP_OFF (CP2.3: strength 0 never bakes).
  // FIX.1c: `aerial` is what the ground is pulled TO above the fade (config/grass/aerial.ts);
  // its default { source: 'mean', k: 0.5 } is the shipped FIX.1 pull, byte-identical.
  grass: { shape: GRASS_SHAPE_REAL, strip: GRASS_STRIP_REAL, light: GRASS_LIGHT_REAL, color: GRASS_COLOR_REAL, cards: GRASS_CARDS_REAL, aerial: GRASS_AERIAL_REAL },
  // R3 CP3.2: the ground group lives in ./ground/floor.ts (this file is at the structure
  // cap); `?rk=GROUND` swaps it for the identity (0, 0) AND compiles the term out.
  ground: GROUND_V1_REAL
};

let armed: boolean | null = null;

/** Is the mode on for this page? URL first (`?real=1` / `?real=0`), then REAL_V1.enabled. */
export function realOn(): boolean {
  if (armed === null) {
    const search = typeof window === 'undefined' ? '' : pageSearch();
    armed = realQueryFrom(search) ?? REAL_V1.enabled;
  }
  return armed;
}

/** Does the skyline map have a READER (CP1.9s)? `horizon.enabled` is the CP1.9 sun-shade use
 * (PARKED: this DEM never crosses the sun), `horizon.skyAo` is the CP1.9s sky-visibility
 * ambient - the reader that runs today, and the reason the bake runs.
 * A material asks THIS for its `REAL_HORIZON` define, never `horizon.enabled`: the define is
 * what compiles the term, so a material that asks `enabled` silently ships no ambient term at
 * all. The first CP1.9s build did exactly that and measured two identical h1 plates. */
export function horizonCompiled(): boolean {
  return REAL_V1.horizon.enabled || REAL_V1.horizon.skyAo > 0;
}

/** Do the sun's three depth PASSES exist for this page?
 * From CP1.2 they exist in real mode and nowhere else, which is what the planner's 09:23
 * order ("shadow.enabled true ONLY inside real mode for this check") means in a config object
 * that is readonly: a live page allocates no map, runs no pass and compiles no term, so it is
 * pixel-identical to the build before R1 (the golden gate proves it).
 * `shadow.enabled` is the SHADING switch on top of those passes - the `REAL_SHADOW` define -
 * and since CP1.3 its shipped value is true, so `?real=1` shades with the cascades while a
 * live URL still compiles none of it (`realDefines` returns `{}` unless `realOn()`).
 * When R10 ships, real mode IS the game and the two collapse into `enabled`. */
export function shadowPassesOn(): boolean {
  return realOn();
}

/** RP1 (planner RP1 brief; user 23:10: "with LOD fix + shadow + grass realsm"): the ONE
 * answer for `?tree3d` when the URL does not name it. Real mode ships the MESH crown,
 * because the P2e LOD fix only exists on the mesh path; `tree3d=0` is the A/B arm; live
 * (no `real`) keeps the billboard default, so the shipped page is untouched. Owned HERE
 * (the quality overlay) so `core/config.ts` carries no mode branch (arch_check 4.4). */
export function tree3dDefault(urlValue: string | null): boolean {
  return urlValue === '1' || (realOn() && urlValue !== '0');
}

/** RP1: does this page arm `REAL_DEFAULT_KILLS` (debug/kills.ts)? The mode is on AND the
 * URL did not say `?rkdef=0` — that one parameter puts the RL2.x plate back, so the old
 * real look stays one URL away for A/B. Read per call (like `realOn` itself): tests arm
 * the mode after import, and a LIVE page never arms the list (byte-identical golden). */
export function realDefaultsArmed(): boolean {
  if (!realOn()) return false;
  const search = typeof window === 'undefined' ? '' : pageSearch();
  // GC1: realKillBag() asks this per frame from the scatter bucket selectors. Parse the
  // URL once per search, not once per call (the same cache shape as ezGate.ts).
  if (search !== defaultsFrom) {
    defaultsFrom = search;
    defaultsOn = urlParam('rkdef') !== '0';
  }
  return defaultsOn;
}
let defaultsFrom = '';
let defaultsOn = true;

/** Workers have no window: the main thread hands them the answer. Tests use it too. */
export function armReal(on: boolean): void {
  armed = on;
}
