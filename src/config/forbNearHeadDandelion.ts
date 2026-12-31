/* forbNearHeadDandelion.ts - the numbers for the near dandelion head
 * (docs/G12_REFERENCE_PASS.md "Dandelion: round 2 after the rebuild").
 * Purpose: the dandelion's head is a pompom of strap florets that ALL root on one
 *   small receptacle and radiate long: the tip is chosen first on a flattened
 *   envelope (equal-area in phi), the strap is the Bezier that reaches it, and the
 *   arch flips sign from the rim (up, so the skirt droops) to the pole (away from
 *   the axis, so the tips return inward and close the knot of dan_centre). This
 *   file is the only place those proportions live; the geometry (render/veg/
 *   nearHeadDandelionGeometry.ts) and the shaders read the same numbers.
 * Inputs: none (a leaf config).
 * Outputs: NEAR_HEAD_DANDELION_V1, and the same numbers as uniforms.
 * Units: fractions of the plant's own head radius (aSize.z / 2) and degrees.
 * Invariants: phiMaxDeg > 90 so the rim hangs below the base plane; bulgeRim and
 *   bulgePole positive (the builder carries the sign); widthPole < widthMid <
 *   widthRim (dan_top: the rows get WIDER outward, 0.06 / 0.10 / 0.15);
 *   threadFootK < 1 and threadFootSink > 0, so a thread's foot is UNDER the
 *   surface it pokes through; bodyRadiusFrac stays inside receptacleR - if the
 *   body shows in a plate it is too big.
 * How to change safely: every field has a one-line comment here and a row in
 *   docs/TUNING.md; the vertex shader reads them as uniforms, so a number can be
 *   moved without touching the shape code. Budget: 1,588 tris per head (190 straps
 *   x 4 x 2 + 80 threads x 3 x 2 + 2 body bands), under the 2,600 round 3 set and
 *   near the 2,504 the old zone layout cost - round 3 buys a 4th strap station, a
 *   3rd thread segment and the knot, and pays for it by dropping to 224 straps. */
import type { NearHeadDandelionConfig } from './forbNearHeadDandelionTypes';

export const NEAR_HEAD_DANDELION_V1: NearHeadDandelionConfig = {
  maxInstances: 160,

  /* ---- counts: dan_top counts 100+ straps; round 2 measured the slabs at twice
    * their configured width because neighbours share a colour, and the fix is
    * narrower straps plus more of them (item 2 asked for 190; at the narrower
    * three-stop width the analytic coverage gate - the straps' area against the
    * cap they hide, 1.5x - needed 210; at 210 the 20:58 side plate still showed
    * background between the rim straps, so 260). 3 stations is enough for a Bezier this
    * shallow; the silhouette comes from the tips. ---- */
  straps: 224,
  /* round 4 (side view): 1.5 packed too many slots against the pole, so the
   * crown was a small cap on a parasol with a crease at the waist. 1.25 moves the
   * mass into phi 30-80, where the photos show one continuous dome from rim to
   * top. The shader reads this too (uPow) - a CPU-only uPow was a TS/GLSL drift. */
  uPow: 1.25,
  /* round 3 item 3: a 4th station, close to the tip, so the tip taper is a curve
   * and not one straight run from the middle of the strap to its end. */
  floretSegments: 4,
  /* round 3 item 2: the FIRST `knotStraps` slots are not envelope straps at all,
   * they are the closed bud of dan_centre (tips pointing IN), and they are the
   * thing that finally roofs the pole over. Round 5 item b: 36, not 24 - at 24 the
   * bare body between them read as a smooth button with a hard edge. */
  knotStraps: 36,
  /* round 5 item b: the knot's straps differ in LENGTH by this fraction of their
   * own length, so the bud's edge is ragged like dan_centre's and not a circle. */
  knotLenJitter: 0.35,
  /* round 6, CORRECTED by the planner at 23:25: the centre IS the knot's own upward
   * straps, as at 1084f86 / d9a8206. So the body is only a FLOOR: painted flat, no
   * cells, no seams, no orange lines, and low enough that no edge of it shows. */
  bodyGold: [0.871, 0.309, 0.0015], // sRGB (240,150,5) - dan_centre's floor
  /* round 6 item 2: a shaded strap must go DEEPER GOLD, not grey-lemon, so the
   * per-strap shade multiplies G harder than R at the dark end. */
  shadeTintR: 0.96,
  shadeTintG: 0.6,
  /* round 3 item 7: 3 segments so a thread is a curve, not a rod. Round 5 item c:
   * 80 read as a field of orange dashes lying on the straps, 55 keeps the fringe
   * at the crown of dan_head without the dashes. */
  threads: 55,
  threadSegments: 3,

  /* ---- the envelope the tips land on (dan_top: head radius about 350 px, so
    * the rim tips sit at about 1.05 of the drawn head radius; item 4: dan_low and
    * dan_head show a TALL rounded dome over the droop, so Rz is 0.80, not the
    * flat 0.62 that read as a pancake from the side) ---- */
  phiMaxDeg: 128,
  envelopeRxy: 1.05,
  /* round 4 (side view): the crown was a cap sitting on a parasol. Taller Rz with
   * the same rim radius makes the meridian one continuous mass from the rim row to
   * the top, so the upper straps overlap the rim instead of stepping. */
  envelopeRz: 0.9,
  envelopeZ0: 0.12,

  /* ---- the receptacle: every foot within 0.30 of the axis, which is why the
    * straps are long (about 1:5 against their width) instead of tiles on a ball.
    * It is a DOME the feet sit on, not a plane: `receptacleH` lifts the inner feet
    * so the knot's straps start under the disc florets' tips instead of climbing
    * from the floor, and `footPow` spreads the feet over the dome instead of
    * gathering all 190 of them onto one point (which left a pencil of straps with
    * the body's dark dome showing around it - the crescent in every head plate).
    * A quarter power puts the innermost foot at 0.22 of the receptacle's radius. ---- */
  receptacleR: 0.3,
  receptacleZ: 0.1,
  receptacleH: 0.34,
  footPow: 0.25,

  /* ---- width: a THREE-stop curve on u (item 2). dan_top measures rim 0.19,
    * middle 0.11, centre 0.06; the old two-stop law ran the WRONG way (pole 0.22
    * > rim 0.17), which is what made the knot a chimney and the middle a slab.
    * The strap still narrows at its own foot by rootK. ---- */
  widthPole: 0.09,
  widthMid: 0.16,
  /* round 3, from the 21:41 side plate: the waist still showed dark gaps at 224
   * straps, and straps cannot be added without breaking the 2,600 tris gate, so
   * the rim and the waist widened a little instead (0.15 merged nothing, 0.19 did
   * at 260 straps - this sits between). */
  widthRim: 0.124,
  rootK: 0.6,
  /* round 3 item 3: the strap narrows over its last 18 % (dan_rimtip tapers near
   * the end instead of stopping like a paddle). */
  tipTaper: 0.35,
  /* round 3 item 2: the knot's straps are all the same width - a bud, not a ramp. */
  knotWidth: 0.08,

  /* ---- the arch: the rim bows UP so its tip droops past horizontal, the pole
    * bows AWAY from the axis so its tip comes back over the knot. The pole number
    * is a compromise: at 0.42 the innermost rows domed so hard that they crossed
    * each other above the pole and left a well you could see down into (a dark
    * crescent in the head plate), and at 0.24 they part around it. ---- */
  bulgeRim: 0.1,
  bulgePole: 0.24,
  knotU: 0.3,
  /* item 3: the knot read as a chimney standing in a hole. The envelope's z is
   * pulled DOWN by this much at the pole, easing off over knotU, so the knot sits
   * IN the dome instead of on top of it. */
  /* round 6 item (1): 0.18 pulled the envelope down into a cup, which is what made
   * the centre read as a ball sitting in a ring. A shallow sink still seats the knot
   * in the dome without digging the hole around it. */
  knotSink: 0.06,
  /* ---- round 3 item 2: THE KNOT. The first knotStraps slots stop following the
    * envelope: their feet sit on the receptacle at knotFootR, their tips land at
    * radius knotTipR0 + knotTipR1 * k / knotStraps (so they nest, innermost last)
    * at height knotTopZ, and they arch AWAY from the axis so each one curves up
    * and curls IN over the pole - that is dan_centre's closed bud, and it is what
    * covers the hole the envelope straps left. ---- */
  /* round 6 head item a: knotTipR1 went 0.09 -> 0.2 to FAN the upward petals, and
   * the outermost tip landed at 0.224, i.e. OUTSIDE these feet, which breaks the
   * curl-over the knot exists for. The feet move out WITH the fan so the rule
   * ("the tips stay inside the feet") keeps its meaning; 0.26 is still inside the
   * receptacle (receptacleR 0.3), so the knot stands on the floor, not on air. */
  knotFootR: 0.26,
  knotTipR0: 0.03,
  knotTipR1: 0.2,
  knotTopZ: 0.62,
  knotBulge: 0.14,
  // the free gutter: rounded sides from two columns of vertices
  gutter: 0.35,

  /* ---- the stigma threads (item 5): they are NOT a tube at the pole. dan_head
   * and the top edge of dan_low show them scattered over the WHOLE upper dome, so
   * each thread stands on the envelope at its own phi, foot under the surface, tip
   * a finger past it. ---- */
  /** how far a thread's tip sits PAST the envelope, not from its foot */
  threadLengthFrac: 0.012,
  threadPhiMaxDeg: 60,
  threadWidthFrac: 0.018,
  threadBulge: 0.08,
  /* round 3 item 7: the control point also leaves the meridian plane along the
   * TANGENT, which is what bends a thread into a hook instead of a rod; the tip
   * is thicker than the root (a club), and only the last fifth is dark orange. */
  /* round 6 item 2, PROVEN on the plate: with threads 0 the lemon crown spikes
   * vanish, so they ARE the threads - and they stood at the same height whether
   * threadLengthFrac was 0.045 or 0.018, so the length is not what held them up.
   * This is: the control point sat 0.3 of the strap ALONG THE TANGENT, so the
   * curve bulged well past its own tip and drew a rod. A thread is now short. */
  threadHook: 0.06,
  threadWidthEndK: 1.0,
  threadTipT: 0.85,
  /** the foot's place along its own envelope radius (0.82 = under the straps) */
  threadFootK: 0.82,
  /* round 5 item c: sunk deeper still (0.06 then 0.12 left the foot ON the strap
   * face, and a foot that shows is an orange dash on a strap). */
  threadFootSink: 0.18,

  /* ---- per-floret variation. The yaw spread stays far under the rim row's
   * spacing so the spiral survives; phi, radius, roll and arch are what the
   * photos actually show ragged. `shadeJitter` is the +-15 % per-strap
   * brightness of item 1 (it used to be a hard-coded 0.26 in the shader). ---- */
  yawJitterRad: 0.05,
  tipPhiJitterDeg: 4,
  tipRadiusJitter: 0.25,
  /* round 3 item 3: the photos' rim tips differ by up to 30 % in LENGTH, while
   * the middle rows are even. So the jitter GROWS with u, from tipJitLo of the
   * full spread at the pole to all of it at the rim. */
  tipJitLo: 0.4,
  rollJitterRad: 0.26,
  /* round 3 item 5: the waist reads edge-on from the side, so only the MIDDLE
   * band (rollBandLo..rollBandHi) gets this much extra roll; the rim keeps its
   * flat, readable skirt. */
  rollMidExtra: 0.29,
  rollBandLo: 0.2,
  rollBandHi: 0.9,
  bulgeJitter: 0.2,
  shadeJitter: 0.3,

  /* ---- the body: a PLUG under the knot, not a dome you can see. The close-up
    * plate (dand_dome) showed the old 0.34/0.3 plug filling the centre as a dark
    * field: the innermost straps stand too steeply to roof the pole over, so
    * whatever sits there becomes the visible centre. It is now small enough that
    * a bare patch reads as a hairline of shadow, and the knot is closed by the
    * straps and the thread brush instead. ---- */
  /* round 3 item 2: back UP to 0.30. With the knot built as a closed bud the
   * body is only a floor behind it, so it may be big enough that no plate sees
   * through the head - and it is painted centreGold, not the gap's orange, so it
   * reads as tissue and not as a hole. */
  bodyRadiusFrac: 0.22,
  /* round 3, from the 21:41 plates: the pole showed a BLACK star - the knot's
   * tips converge at 0.03..0.12 R and z 0.72, but the floor was at 0.34 + 0.12,
   * nearly a radius below, so the camera looked between the bud's straps into
   * shadow. The floor now sits just under them. */
  bodyLiftFrac: 0.05,
  bodyBaseFrac: 0.45,
  /* round 4 item 2: the UNDERSIDE is no longer a cone that narrows to the stem -
   * `dome` showed the background through the waist. A NEGATIVE taper makes it a
   * CUP that flares out as it goes down (0.30 at the equator to 0.30 x (1 + 0.9)
   * = 0.57), and the extra depth brings its lip to z about 0, under the droop, so
   * nothing behind the head can be seen through the strap layer. The dome band is
   * still the small plug the test pins inside receptacleR. */
  bodyTaperFrac: -0.9,
  bodyDepthFrac: 0.45,
  bodyRings: 3,
  bodySides: 24,

  /* ---- the bracts (docs/G12_REFERENCE_PASS.md "Bracts", dan_low3 / dan_stem):
   * a small green cup hidden under the droop, and about ten narrow outer bracts
   * curled back and DOWN toward the stem, some with brown tips. They are straps of
   * their own kind in the SAME instanced draw, built by the same Bezier, so the
   * whole plant stays one draw call. ---- */
  bracts: 20,
  /** the first `bractInner` slots are the upright inner cup, the rest curl down */
  bractInner: 10,
  bractSegments: 3,
  /** the feet of both rings sit on this circle, just under the receptacle */
  bractFootR: 0.27,
  bractFootZ: -0.04,
  /** inner cup: short, upright, its tip at the head's own base plane */
  bractInnerTipR: 0.33,
  bractInnerTipZ: 0.14,
  bractInnerWidth: 0.1,
  /** outer: long, narrow, tip well BELOW the head, control pushed outward so the
   * bract arcs down and back the way dan_low3 shows */
  bractOuterTipR: 0.42,
  bractOuterTipZ: -0.62,
  bractOuterWidth: 0.05,
  bractBulge: 0.22,
  /** about half the outer bracts take the brown anther over their last fifth */
  bractBrownFrom: 0.8,
  bractBrownHalf: 0.5,

  /* ---- the tip: tiny V nicks and rounded corners (dan_rimtip). A square rake
    * reads as a comb; these are 1.2 % of the strap's length. ---- */
  tipTeeth: 5,
  tipToothDepthFrac: 0.006,
  tipCornerDepthFrac: 0.05,
  /* round 3 item 3: the stair-steps at the tips are an ALIASING of the coverage
   * line, not the shape: the AA band was `fwidth(t)` alone, and where the drooping
   * tip is foreshortened that gradient falls under one MSAA sample, so the iso-line
   * snaps to pixel edges and alpha-to-coverage quantizes it into steps. A band of
   * at least tipAaMin of the strap's own length always covers the sample. */
  tipAaMinFrac: 0.004,
  /* round 3 item 6: the ridges were painted stripes (corduroy). Most of the
   * contrast moves into the NORMAL, as soft grooves; a small share stays in the
   * albedo so they survive at arm's length. */
  ridges: 3,
  ridgeAlbedo: 0.12,
  ridgeNormal: 0.25,
  /* round 3 item 4: the foot's shade was a hard block on the middle rows. It
   * reaches further up (under the row above, where it belongs) and the shader
   * ramps it with a second smoothstep so there is no switch to see. */
  rootShadeT: 0.3,
  /* round 3 item 4: dan_centre's rows are deep gold with LIGHTER tips, so the
   * tip end of a strap lifts instead of ending in the same flat tone. */
  tipLift: 0.92,
  /* the shading floor and the ambient gain, measured on the 21:12 top
    * plate: ours (221,173,44) against the photo (254,196,27), i.e. about 13 %
    * dark. They are here, not in the shader, because the shader takes numbers
    * from config only. */
  shadeFloor: 0.55,
  ambGain: 1.35,
  /* item 1: the slab fix. A strap's own long edges darken into the gap's orange
   * over the outer `edgeFrom`..1 of its width, which is what separates two
   * neighbours that otherwise share one flat colour; `strapHueShift` is how far a
   * per-strap hash may pull a strap toward orange. */
  edgeDark: 0.45,
  edgeFrom: 0.72,
  // round 3 item 4: half of this was a dark block on every other strap
  strapHueShift: 0.06,
  /* round 3 item 2: the body is painted centreGold x this, not the gap's orange,
   * so what shows behind the knot reads as tissue. */
  bodyPaint: 0.85,
  /* round 5 item d: dan_low's lower straps are a RICH gold (about 245,191,2), not
   * the pale lemon ours showed from below: a strap whose world normal faces down
   * mixes this much of its colour toward midGold. */
  undersideGold: 0.25,
  /* ---- round 3 item 1: the GRADE, allowed now the measurement is done. Ours sat
    * 10-30 levels under the photo's medians and one tone; pushing the palette
    * moved the render by 5 levels because the tone shoulder eats it. So the near
    * head desaturates NOTHING and pushes saturation the other way AFTER tone
    * mapping and BEFORE the colourspace encode (still linear there, so the grade
    * cannot fight the sRGB curve). The far card must take the same grade in the
    * game phase or the hand-over will show a seam - see docs/TUNING.md. ---- */
  gradeSat: 1.2,
  /* round 9 item 1 (planner 01:47, blob measurement on the FIRST real field plate
   * bench/review/plates2/a06.png): the head's biggest blobs read median (255,214,10)
   * with dark 10 % (255,193,2) - R is CLIPPED at 255, which also flattens the
   * shading, and G is ~22 high against the photo's (245,191,6). The lab under-reads
   * the game sun, so the lab number was too high. Gain 1.1 -> 0.95 unclips R, and
   * the new green cut (below) takes G down without touching R or B. */
  gradeGain: 0.95,
  /* round 9 item 1: the green trim, applied to G AFTER the gain (uGrade.w). 0.90
   * puts the blob median near (245,195,6) and the dark 10 % near (225,160,2), i.e.
   * the shading spread comes back once R stops clipping. */
  gradeGreenCut: 0.9,
  /* round 4 item 3: pushing saturation cannot bring the blue back - at 1.4 it
   * drove it NEGATIVE in mix(vec3(l), rgb, sat) and it clamped to 0, while the
   * photo's sky-lit gold carries B 27-67. So the blue is an ADDITIVE floor after
   * the grade, in linear light, before the encode: 0.03 lands the plate's blue
   * channel near 40. One line, no more colour tuning. */
  gradeBlueFloor: 0.0005,
  /* round 9 item 3 (planner 01:56): CARD ONLY. The same-cam A/B on the fresh
   * bundle (bench/review/plates4/, e50, heads 134 vs 0, tight mask R-B>=150)
   * is geometry (230,189,22) against card (224,187,5): R and G pass the 8 rule,
   * B is 17 sRGB low on the card - the crown's sky ambient has no twin on a flat
   * card. This is the card's own blue, added after the shared grade; the near
   * head never sees it. 0.007 in tone-mapped linear ~= +15 sRGB at B 5. */
  /* MEASURED, THEN PARKED AT 0 (planner 01:56 A/B, same cam e50, same pixels,
   * tight mask R>=200, R>=1.15G, R-B>=150): geometry (230,189,22) vs card
   * (224,187,5) - R and G pass the 8 rule, B is 17 sRGB LOW on the card. The
   * first try 0.007 overshot badly: on the re-shoot the card-side blobs read B 86
   * against the head's 22, i.e. -64, a worse 8-rule fail than the gap it was
   * meant to close, because the far cards catch the sun differently than a
   * crown with a sky hemisphere. Parked at 0 = byte-identical to before; the
   * mechanism stays for a much smaller number (about 0.0015) when it is next
   * measured. */
  cardGradeBlueExtra: 0.0,
  /* round 3 item 1: real petal translucency - light through the strap toward the
   * sun, which is what makes a dandelion glow from behind. */
  transK: 0.5,

  /* ---- colour: linear triples. The stops are set ABOVE the photo medians on
    * purpose: the head's own shading (the gap's root shade, the edge lines, the
    * ridge contrast) plus the renderer's tone curve take about 15 % off the top,
    * so an albedo painted at the photo's own (239,211,39) measured (221,180,49)
    * on the 20:58 top plate against the photo's (240,217,67) - dim and short of
    * green. These stops are the measured correction; re-measure the plate after
    * any change here (docs/G12_REFERENCE_PASS.md round 2 item 6). ---- */
  centreGold: [0.965, 0.434, 0.003], // sRGB (251,177,9): the head's own centre median, 23:25 table
  midGold: [1.0, 0.59, 0.0], // sRGB (255,204,0): the side middle lands (255,189,0); the lemon (255,222,42) was 11 G too high
  rimGold: [1.0, 0.58, 0.0], // sRGB (255,191,0): the rim and skirt are the lemonest place we had (+17 G on the 23:37 plate)
  gapOrange: [0.552, 0.117, 0.003], // sRGB (196,96,10) - the gap, never black
  // round 5 item c: (225,150,25) - the old (214,116,14) was so saturated that the
  // few threads that did show were the first thing the eye caught in dan_head.
  threadTip: [0.552, 0.16, 0.0015], // sRGB (196,110,5): orange gold, not lemon
  /* the bracts: dan_low3's cup is a dull mid green and the curled-over tips are
   * brown, both far darker than the head. */
  bractGreen: [0.0611, 0.0908, 0.0166], // sRGB (70,85,35): dark sage, not the bright 95,120,45
  bractBrown: [0.0975, 0.0423, 0.0144], // sRGB (90,60,30)

  /* ---- the hand-over with the far card: the same band the daisy's mesh uses,
    * so one uNearHead-style uniform can carry both species. ---- */
  radiusM: 5.6,
  fadeFromM: 4.5,
  fadeToM: 5.6
};
