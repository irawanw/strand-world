/* meadowSlopeTrail.ts - what the worn path LOOKS like, not where it is (R3,
 * planner 03:18): "realistic DIRT on the trail ... compaction variation, a
 * lighter trodden centre line, darker damper edges, small-scale mottling at
 * 0.2-0.5 m, scattered pebbles and grit, faint ruts along the path direction,
 * irregular edges". The path's LINE and width live in meadowSlope.ts `trail`;
 * this file is only the surface treatment of that strip, which is why it is a
 * sibling - meadowSlope.ts is at the line cap.
 * Inputs: nothing.
 * Outputs: MEADOW_TRAIL_STYLE, read by render/terrain/trailUniforms.ts ONLY while
 * the habitat lab is armed, so every fraction here is 0 in the shipped world and
 * the live golden cannot move.
 * Invariants: every fraction is 0..1 (a gain on a shader term, so 0 = the term
 * does not exist) and every metre number is positive. The mottling and grit
 * WAVELENGTHS are not here on purpose: they are 0.5 m and its half, which are
 * the ref's own 0.2-0.5 m pebble-and-patch scale and legal literals in GLSL.
 * How to change safely: one row in docs/TUNING.md per number moved, then re-shoot
 * m1 (1 m in the strip), the standing eye looking down the path, and m2 (8 m) -
 * bench/review/R3_sheet.png, with a 4x crop of a path EDGE under each NOW tile. */
export interface HabitatTrailStyle {
  /** how much the trodden CENTRE LINE is lifted toward a dry, pale earth */
  readonly centreLift: number;
  /** how much the strip's EDGE goes darker and greyer (damp, untrafficked) */
  readonly edgeDamp: number;
  /** the 0.5 m mottle around the strip's own colour (compaction patches) */
  readonly mottle: number;
  /** the two foot-worn grooves, as the darkening at their bottoms */
  readonly rut: number;
  /** the bright grit specks, at the 0.25 m lattice */
  readonly grit: number;
  /** metres the path's edge wanders by on top of its own wobbleM */
  readonly bayM: number;
  /** the path's own along-path wavelength, metres: the distance between two
   * neighbouring bays AND the distance over which a rut fades in and out. One
   * number because both are the same thing at the scale of a walked line - how
   * far you go before the ground under you changes its mind. */
  readonly pathWavelengthM: number;
  /** where each groove sits, as a share of the strip's half width, so the ruts
   * pinch in where the path narrows */
  readonly rutOffsetFrac: number;
  /** F3f: the border's non-periodic wander, shared by the GPU border and the CPU sward
   * kill (`world/habitat/trailBay.ts` is the twin). `baySeedM` shifts the lattice between
   * the two banks, `bayOct2Ratio` is the second octave's fineness, `bayAmpScaleM` is the
   * slow noise that decides how far each stretch may wander, and `bayAmpMinFrac` is the
   * share of `bayM` the straightest stretch keeps. All four feed the SAME formula twice. */
  readonly baySeedM: number;
  readonly bayOct2Ratio: number;
  readonly bayAmpScaleM: number;
  readonly bayAmpMinFrac: number;
  /** F3g (planner 13:51): the share of the INWARD wander the border keeps, so a bay
   * cannot starve the path. 1 = symmetric (the old pinch), 0 = widen only. */
  readonly bayNarrowK: number;
  /** F3h (planner 14:25): the sward kill's hard edge, metres (0 = the old coreKillFrac ramp) */
  readonly trailKill: { readonly rampM: number };
  /** F3i (planner 14:53): the grazed band outside the border (share, width m, edge-wander period m) */
  readonly trailGraze: { readonly minFrac: number; readonly widthM: number; readonly noisePeriodM: number };
  /** F3i commit 2 (planner 14:53): the damp skirt, a fixed metre band inside the border */
  /** F3j (planner 15:32): the damp band - width, floor, noise, darkening gain */
  /** Hex-tiled speck: the cell size, the rotation per copy, the offset of the rotated
   * copies, the gain of the slow tone (0 turns the whole thing off and the old lattice comes
   * back, which is what the live page compiles) and the metres that tone wanders over. */
  readonly trailGrain: {
    readonly cellM: number;
    readonly rotRad: number;
    readonly offsetM: number;
    readonly toneGain: number;
    readonly toneM: number;
  };
  readonly trailDamp: { readonly widthM: number; readonly minK: number; readonly noiseM: number; readonly gain: number };
  /** see the field on the object: how much of the half width already counts as
   * the middle of the path, for the dirt row only */
  readonly corePlateauFrac: number;
  /** R3c (planner 05:10, "the trail is invisible at 8 m"): the albedo of the
   * bare soil the sward is REPLACED by across the walked strip, linear light.
   * Everything R3 did so far was a modulation of whatever the splat table
   * produced - and the splat table never learns the path exists, because the
   * trail is not baked into the ground's material blend. A tint of green grass
   * cannot read as soil at 8 m; only a replacement can. The top-down plate
   * (tools/trail_plan.py) showed exactly that: the overlay sat on clean green
   * meadow. This is the ref's bare warm light-brown, inside the `dirtTint`
   * family the user fixed (2.95, 2.9, 2.55 - a warm ratio near 1 : 0.98 : 0.86
   * lifted onto the dirt row's own brightness). */
  readonly soilAlbedo: readonly [number, number, number];
  /** P2a-R: how hard `soilAlbedo` REPLACES the ground under the tread. 1 = the old flat
   * fill, which painted the scanned surface out; 0.55 keeps the colour the review approved
   * and lets the scan's grit and stones read through it. Measured at c1: 0.55 still
   * covered the scan's own grain, 0.3 is where the stones in the scan start to read. */
  readonly soilMix: number;
  /** F3 (planner 11:52): the grit cell in metres. The lattice it used to be was
   * axis-aligned and read as a checker; see shaders/lib/trail.glsl `trailSpeck`. */
  readonly gritScaleM: number;
  /** P2a-R (docs/P2_REAL_GROUND.md): the walked tread's SURFACE is a scanned ground, not
   * a painted one. These are the packed scan ids (config/materialVariants
   * TRAIL_SCAN_ASSETS) the strip's dirt and pebble rows show; `coverMin` is the strip
   * cover from which a pixel counts as tread. The procedural grain, grit, pebbles and
   * relief below are 0 for exactly this reason. */
  /** P3k: how hard the scanned tread replaces the colour and perturbs the normal, read
   * only inside the path frame and only in a measurement mode (0 normal gain = not armed).
   * The tile is the dirt row's own `tileM` from config/materials.ts, not a new number. */
  readonly treadColourK: number;
  readonly treadNormalK: number;
  /** P3l (planner 04:46): the raw scan is hotter and darker than ref A. `treadDesatK` mixes the
   * fetch toward its own mean (R > G > B survives: the mean sits between the channels) and
   * `treadLiftK` brightens it. `farFadeStartM` is the view distance where the scan starts going
   * back into the ground it sits in, ramping to twice it; `narrowHalfM` does the same for a
   * strip narrower than it, full scan at twice it - so the far ribbon is a worn line. */
  readonly treadDesatK: number;
  readonly treadLiftK: number;
  readonly farFadeStartM: number;
  readonly narrowHalfM: number;
  readonly trailScans: {
    readonly dirtAsset: string;
    readonly pebbleAsset: string;
    readonly coverMin: number;
  };
  /** F3: the damp patches - how dark/grey at full strength, and the wavelength
   * of the low-frequency noise that lays them out, metres. */
  readonly dampGain: number;
  readonly dampScaleM: number;
  /** F3: the pebbles - how bright at full strength, and the pebble cell in
   * metres. They favour the margin band and small random patches. */
  readonly pebbleGain: number;
  readonly pebbleScaleM: number;
  /** F3b (planner 12:12): how dark and grey a pebble's body is (0 = no body, a
   * plain tint) and how hard its normal is tipped down the speck gradient. The
   * shading is what makes a stone read at 4-8 m, where a tint does not. */
  readonly pebbleDark: number;
  readonly pebbleBump: number;
  /** P2a: the walked strip's own LIT relief - the dirt must SHADE, not just tint.
   * `bumpGainM` is the bump
   * height in metres (how far a hollow sits below the tread), `bumpScaleM` the size of
   * the big feature it is measured over, and the pair of metres below is where the
   * relief fades out - past that a 2 cm stone is under a pixel and would only shimmer.
   * 0 = no bump, which is every other composition and the live field. */
  readonly bumpGainM: number;
  readonly bumpScaleM: number;
  readonly bumpFadeNearM: number;
  readonly bumpFadeFarM: number;
  /** R3d: the share of the core influence a tuft-sized noise may eat away in the
   * outer band, and the scale of that noise in metres (see `trailDirtLook`). */
  readonly edgeRagFrac: number;
  readonly ragScaleM: number;
  /** F0 (planner 06:10): the gap in edge-influence units by which one segment
   * must clear the runner-up before it owns the path's frame (its along-distance,
   * cross offset and rut direction) alone. Below it the two are averaged, so a rut
   * never snaps direction at a fork. Small = a sharp hand-over, and a sharp
   * hand-over between three segments at the post is the star of straight cuts. */
  readonly ownBand: number;
}

export const MEADOW_TRAIL_STYLE: HabitatTrailStyle = {
  /* P3a (planner 21:25, docs/P3_LIVE_PATH.md): every procedural dirt gain is 0,
   * so trailDirtLook takes its early return and the strip's surface is the
   * scanned layers and nothing else. The three below were the last painted ones:
   * the trodden line, the darker damper edge and the two ruts. */
  centreLift: 0,
  edgeDamp: 0,
  mottle: 0, /* P2a-R: the scan's own mottle, not a procedural one */
  rut: 0,
  grit: 0, /* P2a-R: the scan's grit (rocky_trail_02), not specks drawn over it */
  bayM: 0.08,
  pathWavelengthM: 6,
  rutOffsetFrac: 0.5,
  baySeedM: 23,
  bayOct2Ratio: 2.31,
  bayAmpScaleM: 6,
  bayAmpMinFrac: 0.35,
  bayNarrowK: 0.3,
  trailKill: { rampM: 0.15 },
  trailGraze: { minFrac: 0.25, widthM: 0.6, noisePeriodM: 9 },
  trailGrain: {
    cellM: 0.5,
    rotRad: Math.PI + Math.PI / 3,
    offsetM: 3.1,
    toneGain: 0.15,
    toneM: 7
  },
  trailDamp: { widthM: 0.25, minK: 0.3, noiseM: 1.5, gain: 0 },
  /* R3c (planner 05:10, "the path is invisible at 8 m"): the share of the core
   * influence that already counts as FULLY walked for the dirt row. The influence
   * saturates only on the axis, so the dirt the ground paints was a thread inside
   * a path 0.6-1.8 m wide; 0.5 fills the strip the sward has left bare. Twin in
   * world/habitat/trail.ts `trailCorePlateau` and in shaders/lib/splat.glsl. */
  corePlateauFrac: 0.5,
  /* R3d (planner 05:45): sampled out of the ref, not guessed - the median of
   * three bare patches in bench/review/R3_ref.png, sRGB to linear, with
   * tools/ref_soil_sample.py: (170,137,89) in the sun, (190,139,98) brighter
   * still, (115,106,56) in a shade; the mean of the three linear triples is
   * what is here. Ratio 1 : 0.60 : 0.24 - a red-brown, where the guess before
   * was 1 : 0.71 : 0.48, which is why it read as a pink-beige decal. */
  /* F3 (planner 11:52): a TINT near 1, no longer an albedo. The pack's dirt and
   * pebble rows now reach the eye through the splat table, so this only nudges
   * their family - the ratio the user fixed (1 : 0.93 : 0.82, warm) at full
   * brightness, so the grain, normal and roughness of the pack survive. */
  soilMix: 0.5,
  soilAlbedo: [0.545, 0.326, 0.13], /* F3: tried as a tint near 1 - the pack's dirt row alone drew the strip DARK GREEN at c1 and the path vanished (see shaders/lib/trail.glsl), so the soil colour stays */
  treadColourK: 1,
  treadNormalK: 0.5,
  treadDesatK: 0.3,
  treadLiftK: 3.4,
  farFadeStartM: 10,
  narrowHalfM: 0.35,
  trailScans: { dirtAsset: 'trail_dirt', pebbleAsset: 'trail_grit', coverMin: 0.5 },
  gritScaleM: 0.25,
  dampGain: 0,
  dampScaleM: 6,
  pebbleGain: 0, /* P2a-R: the stones are in the scan; 3D ones are P2c */
  pebbleScaleM: 0.5,
  pebbleDark: 0, /* P2a-R: with pebbleGain 0 the term is off; kept for the knob */
  pebbleBump: 0, /* F3f step 1: dropped - the finite difference jumped at rotated cell boundaries */
  /* P2a-1 built this (2 cm over an 18 cm feature, second octave at a third, gone by
   * 16 m - see docs/P2_REAL_GROUND.md) and P2a-R retires it: a procedural noise stack is
   * not a surface, and the scan's own normal map does the shading for less. The numbers
   * stay here so the knob is still one line away. */
  bumpGainM: 0,
  bumpScaleM: 0.18,
  bumpFadeNearM: 5,
  bumpFadeFarM: 16,
  /** R3d (planner 05:45, "the edge is a clean ribbon"): how much of the core
   * influence a tuft-sized noise may eat away, scaled by how far the point is
   * from the trodden line, so the sward invades the OUTER band and the middle
   * stays walked. 0 is the clean ribbon. */
  edgeRagFrac: 0,
  /** the scale of that invasion, metres - a sward tuft, not a metre of bay */
  ragScaleM: 0.45,
  ownBand: 0.25
};
