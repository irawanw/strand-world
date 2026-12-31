/* kindGrass.ts - the main meadow grass kind (tussocks + carpet, out to farM).
 * One GrassKindTuning block of GRASS_V1 (config/grass.ts); every field is
 * documented on the GrassKindTuning interface in config/grass/grassTypes.ts. */
import type { GrassKindTuning } from './grassTypes';

export const GRASS_KIND: GrassKindTuning = {
  /* 8 192 slots / 64 m^2 = 128 slots/m^2; the keep
   * chain (density x field x mask) now leaves ~100 of them alive in a meadow
   * x ~3.5 fans = ~350-400 blades/m^2 within r0. The carpet is MANY thin
   * blades (carpetWidth 0.010-0.018 m), the view-facing yaw keeps each
   * one ~1.5 px at every angle. */
  /* 1.5x the
   * slots per m^2, every one a WORLD blade on the same R2 sequence, with the
   * knee pulled in (distM 9.8 -> r0 7.35 = 9 / sqrt(1.5)) so past r0 the
   * share x slots is EXACTLY the old field's. Inside ~7 m the eye looks DOWN
   * into the sward and saw soil between the blades - the B3 near lattice
   * patched that with a camera-centred population, which read as a disc that
   * follows the player. The 6144 tier keeps the curved form (no leaf: the
   * leaf is gone by r0), so the curve->flat swap stays at 12.7 m, where it
   * was. 2x (16384, r0 6.75) measured +3.45 ms GPU on hill_near. */
  bladesNear: 12288,
  tiers: [
    /* `distM` sets r0 = 0.75 x it, the radius of FULL density; tier borders
     * are DERIVED (grassLayout `tierDistances`), so this value is only the
     * share curve's knee. Target: >= 150 blades/m^2 through the 8-16 m band;
     * at r0 7.5 the
     * (r0/d)^2 share left only ~66/m^2 at 16 m. Must stay above ~6.7 m
     * (the 3 % pop tolerance grassLayout.test.ts pins). */
    { distM: 9.8, blades: 12288 },
    { distM: 12, blades: 6144, curve: true },
    { distM: 16, blades: 4096 },
    /* the 64-slot tier that carried 96-200 m drew MORE
     * blades than every nearer ring together (1 790 patches x 64), each under a
     * pixel wide. The field now ends with this tier at `farM`; past it the ground's
     * own under-grass tint (ground.glsl `uGrassGroundTint`, fed by the same density
     * field) carries the colour, which is all a 1-px blade was contributing. */
    { distM: 60, blades: 256 }
  ],
  farM: 100, // = detailRings ringsFor(R).grassFarM (capped by GRASS_BLADE_MAX_M)
  /* 0.25-0.75 m. The R1e
   * 0.12-0.6 read short and sparse next to the reference; the clump field and
   * fieldHeight below still spread it, heightCeilM keeps the tallest plant
   * under a metre, and the heightExp keeps the median near half the range. */
  heightMinM: 0.25,
  heightMaxM: 0.75,
  heightExp: 1.5,
  /* width FOLLOWED height: the PV-b2 2.2-4.5 cm hid the
   * ground on a 0.3 m blade, but on the 0.6-0.95 m canopy R1e grows the aspect
   * ratio becomes 25:1 and the field is corn. Real 0.6 m grass is 3-5 mm wide.
   * 0.8-1.6 cm is still 3x wider than a real blade - a shader ribbon under ~1 px
   * shimmers, and `minPxWidth` already widens anything below 1.5 px, so the far
   * field keeps its coverage and only the close-up aspect changes. The census
   * coverIndex drops to ~1.0 by the CPU formula, but that formula counts SLOTS and
   * the near tier draws four fans a slot, so the ground still cannot read through. */
  widthMinM: 0.012, // 1.2-2.4 cm, ref 01 measures 1.0-2.5 cm
  widthMaxM: 0.024,
  // The brief's rule: meadow grass carries the field, forest floor is a thin
  // under-storey, dirt gets the tufts that hold a rut together, sand and bare
  // rock nothing.
  /* the density CHAIN was the cap,
   * not the slots. The real splat at the cam is a BLEND (cover.density 0.39,
   * world mean 0.26), so the k.z draw passed only ~33 % -> ~48 slots/m^2 ->
   * ~190 blades/m^2 while ref 01 shows hundreds. The gains are raised
   * GLOBALLY (no camera-centred knob): grass_ground 1 -> 2 makes the cam's
   * blended meadow read ~0.8, so the draw keeps ~65 % -> ~120 slots/m^2 ->
   * ~480 blades/m^2 (the >= 400 gate). The ground's under-grass tint and the
   * TSL table read the SAME gains, so the soil greens with the field. */
  ledgeByLayer: { rock: 2, gravel: 1.2, cliff_rock: 0.8 },
  /* R3 CP3.1: the three REAL-only layers carry the SAME gain as the live layer they
   * replace (thatch under the sward = grass, litter under the canopy = forest_floor),
   * so arming realism moves the GROUND texture without thinning the sward; `scree` is
   * bare stone, so 0 (a missing key also reads 0 - it is written to say so). */
  densityByLayer: {
    grass_ground: 2,
    forest_floor: 1.3,
    dirt: 0.3,
    sand: 0.1,
    meadow_thatch: 2,
    forest_litter: 1.3,
    scree: 0,
  },
  /* A patch reaches full quality at density 0.25 (a dense meadow is ~0.6-1.0 at
   * the layer gain above); below that it keeps proportionally fewer blades, down
   * to a 0.2 floor so a scattered sward still exists. */
  qualityAtDensity: 0.25,
  qualityFloor: 0.2,
  // a sparse far field
  // must stay a field of THIN, short blades over the grass-tinted ground, not a few
  // survivors widened 3x and lengthened - those read as rock pyramids at 100 m+.
  sparseHeightGain: 0,
  slopeRampDeg: 30, // user 12-30: green slopes keep their grass (was 15..35)
  slopeMaxDeg: 52,
  widthBoostMax: 1.25, // 1.4 let a 2 cm blade come back as 2.8 cm
  // (the corn-leaf close-up); thinning may now buy 25 % width only.
  /* The dissolve spans the last `fadeM` metres BEFORE farM (the shader's twin
   * is `vKeep = clamp((uFarM - d)/uFadeM)`), so at farM 100 this dissolves
   * 75-100 m (a quarter of the range, detailRings grassFadeM): the near 75 m
   * is untouched (the PV-b gate looks inside 20 m, the agreed gate inside
   * 30 m), and a screen-door dissolve is what a three-pixel blade can carry
   * without becoming a dashed spike. */
  fadeM: 25,
  /* the palette is already at plant brightness, so the old ramp
   * (0.68 -> 1.35, which compensated for the dark soil mean it used to wear)
   * painted black roots and a glowing tip. */
  rootShade: 0.85,
  tipShade: 1.08, // 1.12 + 0.5 translucency painted cream flags (tips less pale)
  midribGain: 1.04, // softer - 1.06/0.72 read as a creased straw
  bladeEdgeShade: 0.8, // ...tube in the close-up; still a visible fold
  rootAo: 0.45,
  dryMix: 0.1, // width/tip only now - the straw COLOUR share is strawShare
  dryYellowTint: 0.35, // dry ground tints green blades yellower, not gold
  dryFieldMax: 0.55,
  colourGain: 1,
  // Blades wear their own palette, not the soil's grain.
  grainAsset: '',
  grainTileM: 0.6,
  /* the ref-01 near-grass mean is sRGB
   * (53,67,28) = G/R 1.25 (an earlier reading of 1.78 was wrong, and the
   * deep blue-green body it led to reads "watermelon"). The whole field
   * (near=mid=far) now aims at G/R 1.20-1.30 with a yellower body; the
   * distance ramps that used to darken/dry the far field are gone from
   * grass.vert (the far look IS the look). Measured slope:
   * render G/R moves ~0.37 per unit of albedo G/R. */
  lushColour: [0.027, 0.093, 0.021], // B = R albedo -> rendered B/R ~0.52
  tipColour: [0.17, 0.23, 0.062], // -8 % value, same hue - less pale tip
  strawColour: [0.2, 0.165, 0.085],
  groundPull: 0.15,
  translucency: 0.5, // ref 01's sunlit halo (blades glow against the key)
  specular: 0.06,
  droop: [0.1, 0.2],
  faceYawBlend: 0.5,
  tipTaperFrom: 0.7,
  hueCurvGain: 6,
  groundNormalMix: 0.6,
  windSin: 0.035,
  windGust: 0.15,
  phaseJitter: 0.3,
  swayRateRadPerS: 2.2,
  curl: 0.12,
  minPxWidth: 1.5,
  /* The clump field spans 0.4-1.6 x, so a 2.5 m drift of
   * tall grass sits next to a scuffed short patch; 8% of the blades are stems at
   * 2 x that poke through the mat; 20% of the tufts carry a narrow seed head that
   * goes straw from 0.85 up; the 4th fan of tier 0 is a LEAF 0.5 x the stem's
   * length, rooted 0.35-0.55 up it and leaned 45-60 deg out; the last 18% of `up`
   * dissolves so a tip is not a hard cut; and a tall blade narrows, because 4 cm on
   * a 0.9 m blade is a corn leaf, which is what the first R1e shot was. */
  clumpRange: [0.4, 1.6],
  /* the compounding thinning
   * ate ~80 % of the field - tussock cells masked 25 %, and the 14 m field's
   * 0.25 low end cut the survivors again. Now: 35 % tussock slots, 12 % of
   * their cells bare, and the field swings 0.45-1.25, so a lush cell keeps
   * ~90 % of its slots and BARE ground comes from the 14 m drift only. The
   * carpet is many thin short blades, not a few wide curled chips;
   * raised the carpet width (below) so the cover index passes 1.0. */
  tussockShare: 0.35,
  clumpCellM: 0.9,
  clumpPull: 0.5,
  clumpJitter: 1,
  clumpEmpty: 0.08, // fewer bare tussock cells (was 0.12, ~4 % of slots)
  clumpSize: [0.6, 1.6],
  clumpHeight: [0.7, 1.7],
  carpetHeight: [0.5, 0.8],
  /* Cover gate: cover index >= 1.0, raised by carpet width / fan count, not
   * slots. walk_ground measured 0.76 at [0.010,0.018] and 1.00 at
   * [0.014,0.026]; 1 mm more headroom cost ~1 ms GPU at walk_path, so it is
   * not taken. */
  carpetWidth: [0.014, 0.02], // cap ~2 cm - wider read as flat pale straps
  carpetBend: [0.3, 0.5],
  tuftRootDark: 0.4, // root AO now shades EVERY blade
  carpetRootDark: 0.58, // the carpet floor lifts
  clumpLeanRad: 0.16,
  crossShare: 0.3,
  crossLeanDeg: [35, 60],
  clumpHue: 0.8,
  clumpZone: [5, 0.6, 2.2], // 12-27: tussock share 21-77 % by place (grassTypes)
  clumpLight: 0.35, // 12-27: each tuft +-17 % lighter/darker than its neighbours
  patchVar: [1.8, 0.35, 0.45, 0.6], // 12-27: plant groups +-17 % light, +-22 % height
  fieldScaleM: 14,
  /* the bare
   * there is a DRIFT dip, so raise the dip globally - field floor 0.45->0.6,
   * carpet floor 0.7->0.9. Not camera-centred: the whole country fills in. */
  fieldDens: [0.6, 1.25],
  /* there the SPLAT rule
   * itself is ~0.5 and the floor only reached it. Past 1 the floor TOPS UP
   * sparse grass ground (density x floor, clamped): lush cells saturate,
   * sparse cells fill. Global - the whole country fills, not a camera patch. */
  carpetDensFloor: 1.15,
  fieldHeight: [0.85, 1.15],
  tallStemShare: 0, // CLOSED - the 8 % tall stems read
  // as thin hair sticks in every close-up (USER cam); ref 01's height comes
  // from the sward itself, not from stray 2x stems.
  tallStemGain: 2,
  seedStemShare: 0, // CLOSED too - the 1 % seed stalks are the dashed
  // hair sticks crossing the USER cam right half (the tallStemShare family).
  seedStemHeight: 1.6,
  seedStemWidth: 0.45, // the tall dry sticks get thinner, not fewer only
  seedTipFrom: 0.85,
  leafRootFrac: [0.35, 0.55],
  leafLeanDeg: [30, 50],
  leafLength: [0.25, 0.4],
  leafWidth: 0.7,
  leafDroop: 0.12,
  tipFade: [0.82, 1.25],
  // 0.6 base x 1.6 clump already reaches 0.96; the tall stems and the seed head are
  // cut at the same ceiling, so the tallest plant in the field is just under a
  // metre and the macro camera does not walk into a reed bed.
  heightCeilM: 0.75, // = heightMaxM (12-13: 0.95 drew the 'very long' strands)
  widthTallFromM: 0.35,
  widthTallScale: 0.9 // 12-13: 0.7 thinned the tall blades into strands
};
