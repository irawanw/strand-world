/* (see the field list: maxInstances caps the draw, so the tris stay inside the
 * forb gate next to the daisy's own near head) */
/* forbNearHeadDandelionTypes.ts - the shape of NEAR_HEAD_DANDELION_V1.
 * Purpose: the near dandelion head's numbers, typed, so the geometry builder,
 *   the vertex shader's uniforms and the unit test cannot disagree silently.
 * Inputs: none. Outputs: the interface the config and the renderer import.
 * Units: every length is a FRACTION OF THE PLANT'S OWN HEAD RADIUS (aSize.z / 2),
 *   so headScale moves the mesh with the plant; every angle is degrees.
 * Layout (docs/G12_REFERENCE_PASS.md "Dandelion: rebuild the strap layout"): one
 *   spiral of `straps` florets, no zones. The TIP is chosen first on a flattened
 *   envelope (equal-area in phi, so no rings and no pole hole), the FOOT on a
 *   small receptacle, and the strap is the quadratic Bezier between them; width,
 *   arch and colour are smooth functions of the slot's u.
 * Invariants: straps >= 1; floretSegments >= 2; widthPole < widthMid < widthRim;
 *   threadFootK < 1 (the foot is under the surface); phiMaxDeg > 90 (the skirt hangs
 *   below the base plane); bulgeRim and bulgePole > 0 (the sign flip lives in the
 *   builder: the rim arches UP, the pole arches AWAY from the axis); bodyRadiusFrac
 *   > receptacleR (the body must reach past the outermost foot).
 * How to change safely: add the field here FIRST, then the config, then the
 *   uniform in shaders/forbHeadDandelion.vert.glsl (or .frag.glsl) and the
 *   matching line in nearHeadMaterial.ts. */
export interface NearHeadDandelionConfig {
  /** instance cap for the draw */
  readonly maxInstances: number;

  /* ---- counts: ONE spiral, so `straps` alone places every floret ---- */
  readonly straps: number;
  /** the spiral's density law: u = ((slot + 0.5) / straps) ^ uPow. An inner
   * strap is about six times SHORTER than a rim strap, so a uniform `u` leaves
   * the centre under-covered (the body showed through as a dark crescent);
   * uPow > 1 moves slots inward, where they are needed, and thins the rim,
   * where the long straps overlap three deep anyway. */
  readonly uPow: number;
  readonly floretSegments: number;
  /** round 3 item 2: the first `knotStraps` slots are the closed bud of
   * dan_centre - tips pointing IN - not envelope straps (see knotFootR) */
  readonly knotStraps: number;
  /** the stigma threads: their own spiral over the whole upper dome (dan_head) */
  readonly threads: number;
  readonly threadSegments: number;

  /* ---- the envelope the TIPS land on: an oblate cap, phi equal-area ---- */
  /** the outermost tip's angle from the head axis, degrees (> 90 = it hangs) */
  readonly phiMaxDeg: number;
  /** the envelope's equatorial and polar radii, and where its axis starts */
  readonly envelopeRxy: number;
  readonly envelopeRz: number;
  readonly envelopeZ0: number;

  /* ---- the receptacle all the feet share: a dome (radius, base height, height)
   * and the law that spreads the feet over it: footR = receptacleR * u^footPow ---- */
  readonly receptacleR: number;
  readonly receptacleZ: number;
  readonly receptacleH: number;
  readonly footPow: number;

  /* ---- the strap's width: a THREE-stop smooth function of u (dan_top: rim
   * 0.19, middle 0.11, centre 0.06) and of t ---- */
  readonly widthPole: number;
  readonly widthMid: number;
  readonly widthRim: number;
  /** the foot's width as a share of the tip's (a strap is narrow where it starts) */
  readonly rootK: number;
  /** round 3 item 3: how much of the width a strap loses over its last 18 % */
  readonly tipTaper: number;
  /** round 3 item 2: the knot's straps are one width, not a ramp */
  readonly knotWidth: number;

  /* ---- the arch: how far the Bezier's control point leaves the chord ---- */
  /** the rim's arch, up (so its tip droops), and the pole's, away from the axis
   * (so its tip returns inward and closes the knot); knotU is where the sign
   * flip finishes */
  readonly bulgeRim: number;
  readonly bulgePole: number;
  readonly knotU: number;
  /** item 3: how far the envelope's tip z drops at the pole, easing off over
   * knotU, so the knot sits IN the dome instead of standing on it */
  readonly knotSink: number;
  /* ---- the KNOT (round 3 item 2): slot k < knotStraps leaves the envelope.
   * foot at knotFootR on the receptacle, tip at radius knotTipR0 + knotTipR1 *
   * k / knotStraps (they nest) at height knotTopZ, arched by -knotBulge (AWAY
   * from the axis, so the tip curls back IN over the pole). ---- */
  readonly knotFootR: number;
  readonly knotTipR0: number;
  readonly knotTipR1: number;
  readonly knotTopZ: number;
  readonly knotBulge: number;
  /** round 5 item b: a knot strap's length varies by this fraction of itself, so
   * the bud's edge is ragged and not a circle. */
  readonly knotLenJitter: number;
  /** round 5 item b: a cell of the mosaic painted on the body's top, in head
   * radii, and how dark the line between two cells is. */
  /** round 6, corrected: the body's flat floor colour, sRGB (240,150,5). The centre
   * is the knot's upward straps; the body must never read as an object. */
  readonly bodyGold: readonly [number, number, number];
  /** round 6 item 3: the body's top is flat deep gold, cells only brighter/darker
   * by this, and a seam only DARKENS that gold (no orange line). */
  /** round 6 item 2: a shaded strap multiplies R and G by these at the dark end,
   * so it goes deeper gold instead of grey-lemon. */
  readonly shadeTintR: number;
  readonly shadeTintG: number;
  /** how much the face normal leans outward across the strap: rounded shading
   * with the same two columns of vertices */
  readonly gutter: number;

  /* ---- the stigma threads: short spikes standing through the envelope over the
   * whole upper dome (item 5). threadLengthFrac is measured PAST the envelope. ---- */
  readonly threadLengthFrac: number;
  readonly threadPhiMaxDeg: number;
  readonly threadWidthFrac: number;
  readonly threadBulge: number;
  /** the foot's place along its own envelope radius, and its sink below it */
  readonly threadFootK: number;
  readonly threadFootSink: number;
  /* ---- round 3 item 7: the thread's curve and its club. threadHook is the
   * control point's TANGENTIAL offset as a share of the thread's length (that is
   * the hook); threadWidthEndK is the tip's share of the root's width (> 1 = a
   * club); threadTipT is where the dark orange anther starts. ---- */
  readonly threadHook: number;
  readonly threadWidthEndK: number;
  readonly threadTipT: number;

  /* ---- per-floret variation, hashed on plantKey() x strap index ---- */
  readonly yawJitterRad: number;
  /** the tip's angle spread, degrees, and its radius spread as a share */
  readonly tipPhiJitterDeg: number;
  readonly tipRadiusJitter: number;
  /** round 3 item 3: the tip jitter GROWS with u; this is its share at the pole */
  readonly tipJitLo: number;
  /** the strap's own pitch: it rotates about its length (dan_top: every plate
   * tilted a little differently) */
  readonly rollJitterRad: number;
  /** round 3 item 5: extra roll for the MIDDLE band only (the waist reads
   * edge-on from the side), between rollBandLo and rollBandHi */
  readonly rollMidExtra: number;
  readonly rollBandLo: number;
  readonly rollBandHi: number;
  readonly bulgeJitter: number;
  /** the per-strap brightness spread, peak-to-peak share (item 1) */
  readonly shadeJitter: number;

  /* ---- the body under the straps: small, closed at the pole, gap orange.
   * bodyBaseFrac is the height of the ellipsoid's EQUATOR: the dome's widest
   * circle. It has to sit at the height of the knot's opening, because that is
   * what the camera looks down through - with the equator at z 0 (the old law)
   * the body was a low dome far below the knot, and the close-up plate showed
   * grass through the head. ---- */
  readonly bodyRadiusFrac: number;
  readonly bodyLiftFrac: number;
  readonly bodyBaseFrac: number;
  readonly bodyTaperFrac: number;
  readonly bodyDepthFrac: number;
  readonly bodyRings: number;
  readonly bodySides: number;

  /* ---- the BRACTS (docs/G12_REFERENCE_PASS.md "Bracts"): a green cup under the
   * droop and a ring of narrow bracts curled back and DOWN toward the stem. They
   * are straps of their own kind in the same instanced draw, built by the same
   * Bezier, so the plant stays one draw call. ---- */
  readonly bracts: number;
  /** how many of them are the upright inner cup; the rest curl down */
  readonly bractInner: number;
  readonly bractSegments: number;
  /** both rings stand on this circle, just under the receptacle */
  readonly bractFootR: number;
  readonly bractFootZ: number;
  readonly bractInnerTipR: number;
  readonly bractInnerTipZ: number;
  readonly bractInnerWidth: number;
  readonly bractOuterTipR: number;
  readonly bractOuterTipZ: number;
  readonly bractOuterWidth: number;
  /** how far a bract's control point leaves its chord, outward, so it arcs down */
  readonly bractBulge: number;
  /** brown from this `t` on the bracts whose hash is above 1 - bractBrownHalf */
  readonly bractBrownFrom: number;
  readonly bractBrownHalf: number;
  /** round 3 item 2: the body is centreGold x this, so it reads as tissue */
  readonly bodyPaint: number;
  /** round 5 item d: how much a DOWN-facing world normal mixes the strap's colour
   * toward midGold (dan_low's lower straps are a rich gold, not pale lemon). */
  readonly undersideGold: number;

  /* ---- the tip cut (fragment shader): V nicks and rounded corners ---- */
  readonly tipTeeth: number;
  /** nick depth and corner round-off, as a share of the strap's length */
  readonly tipToothDepthFrac: number;
  readonly tipCornerDepthFrac: number;
  /** round 3 item 3: the floor of the coverage band, as a share of the strap's
   * length. Below one MSAA sample the iso-line aliases into stair-steps. */
  readonly tipAaMinFrac: number;

  /* ---- paint ---- */
  readonly ridges: number;
  readonly ridgeAlbedo: number;
  /** round 3 item 6: the share of the ridge that lives in the NORMAL (soft
   * groove) rather than in the albedo (painted stripe) */
  readonly ridgeNormal: number;
  /** how far up a strap the gap's shadow reaches, as a share of its length */
  readonly rootShadeT: number;
  /** round 3 item 4: how much lighter a strap's tip is than its body (dan_centre) */
  readonly tipLift: number;
  /** the lighting's floor on a strap turned away from the sun, and the ambient
   * gain: both measured against the plate medians, not free parameters */
  readonly shadeFloor: number;
  readonly ambGain: number;
  /** item 1: how dark a strap's own long edges go, over which share of its width,
   * and how far a per-strap hash may pull its colour toward orange */
  readonly edgeDark: number;
  readonly edgeFrom: number;
  readonly strapHueShift: number;
  /* ---- round 3 item 1: the near-head GRADE (after tone mapping, before the
   * colourspace encode) and the petal translucency. The far card needs the same
   * grade at the hand-over - docs/TUNING.md. ---- */
  readonly gradeSat: number;
  readonly gradeGain: number;
  /** round 9 item 1: G trim AFTER the gain (uGrade.w), dandelion head only. */
  readonly gradeGreenCut: number;
  /** round 4 item 3: additive blue in LINEAR light, after the grade. */
  readonly gradeBlueFloor: number;
  /** round 9 item 3: card-only blue after the shared grade (far card only). */
  readonly cardGradeBlueExtra: number;
  readonly transK: number;

  /* ---- colour: linear triples, painted on u (not on a zone) ---- */
  readonly centreGold: readonly [number, number, number];
  readonly midGold: readonly [number, number, number];
  readonly rimGold: readonly [number, number, number];
  readonly gapOrange: readonly [number, number, number];
  /** what a stigma thread ends in: dark orange, not brown */
  readonly threadTip: readonly [number, number, number];
  /** the bracts: dan_low3's mid green at the root, brown over their last fifth */
  readonly bractGreen: readonly [number, number, number];
  readonly bractBrown: readonly [number, number, number];

  /* ---- the hand-over with the far card ---- */
  readonly radiusM: number;
  readonly fadeFromM: number;
  readonly fadeToM: number;
}
