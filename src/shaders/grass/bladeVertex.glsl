/* grass/bladeVertex.glsl - stage 8: this vertex's world position on the blade.
 *
 * The blade mesh gives each vertex position = (side -1..1, up 0..1.25, depth);
 * the curved tiers have several rows (grassLayout.ts rowsForTier: ROWS_CURVE),
 * the far tiers one quad (ROWS_FLAT).
 * Shape terms, applied in this order (each is one function below):
 *   root point + tuft offset          bladeRootPoint
 *   width x taper, wind bend          bladeBodyOffset
 *   splay, clump lean, carpet bend, droop   bladeTuftOffsets   (grass only)
 *   cone clamp (tip stays above ~51 deg)    bladeConeClamp     (tussocks only)
 *   rise, leaf reach, crossing lean, leaf droop  bladeRise
 * Row-shape terms (q2/q3/q4/bShape) have straight twins: at linT = 1 every row
 * lies on the line the far tier's 2-row quad draws, so the tier swap is invisible.
 * A leaf's `up` restarts at 0 but it sits leafRootFrac up its stem, so every
 * bend term uses the STEM's up (upB) and height (bendH): the leaf continues the
 * stem's curve through the joint instead of showing an elbow.
 * How to change safely: the cone clamp is ONE rigid factor from the tip's
 *   closed-form reach. A per-vertex clamp bends the polyline where it engages,
 *   which draws a mid-blade elbow. */

/* arm `?gNear=1`: edge-on width boost (config/grass/nearBoost.ts edgeWidthK).
 * OFF is 0 -> the branch never runs and the width math is byte-identical. */
uniform float uEdgeWidthK;

struct BladeRow {
  float up;     // this vertex's own up (0 root .. 1 tip, 1.25 on the tip row)
  float upB;    // the stem's up along a leaf (== up for a blade)
  float bendH;  // the height the stem terms use (a leaf's stem, a blade's own)
  float q2;     // up^2 (or up at linT 1)
  float q3;
  float q4;
  float bShape; // wind bend profile
  float width;  // this row's half-width before the taper: a leaf is 0 for its
                // first 2 cm (it lives inside the stem sheath, so the two
                // never show as an L)
};

BladeRow bladeRow(Blade bl, float up) {
  BladeRow r;
  r.up = up;
  r.upB = mix(up, bl.leafRootFrac + up * (1.0 - bl.leafRootFrac), bl.isLeaf);
  r.bendH = mix(bl.height, bl.stemH, bl.isLeaf);
  r.q2 = mix(r.upB * r.upB, r.upB, bl.linT);
  r.q3 = mix(r.upB * r.upB * r.upB, r.upB, bl.linT);
  r.q4 = mix(r.upB * r.upB * r.upB * r.upB, r.upB, bl.linT);
  r.bShape = mix(pow(max(r.upB - 0.15, 0.0) / 0.85, 1.6), r.upB, bl.linT);
  r.width = bl.width * mix(1.0, smoothstep(0.0, 0.02, up * bl.height), bl.isLeaf);
  return r;
}

/** The ground point, then the tuft footprint at the BASE only (a leaf starts
 * on the stem axis). The slot point stays the sampling point, so all fans of a
 * slot answer the same ground and thinning tests. */
vec3 bladeRootPoint(Blade bl, BladeFrame fr) {
  vec3 p = vec3(bl.xz.x, bl.groundY + 0.004, bl.xz.y);
  p.xz += fr.face0 * uTuftR * (1.0 - bl.isLeaf);
  return p;
}

/** Width with taper (linear to uTaper, then to a point from uTipTaperFrom),
 * moss ring-corner lumps, the wind bend, and the `?gNear` edge-on boost:
 * how square the width axis sits to the line from the camera to this blade,
 * clamped to uEdgeWidthK, divides the width, so a grazing blade thickens instead
 * of rasterizing as a sub-pixel dotted hairline (the worm-cam streaks). It reads
 * the camera POSITION, never its rotation: turning the view must not resize a
 * blade. Inside 1 m the line to the blade swings too fast to use, so the boost
 * fades out there (no shimmer at the feet). */
void bladeBodyOffset(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
  float width = r.width;
  if (uEdgeWidthK > 0.0) {
    vec2 toCam = cameraPosition.xz - bl.xz;
    float camLen = max(length(toCam), 1e-4);
    float square = abs(fr.right.x * toCam.y - fr.right.z * toCam.x) / camLen;
    width /= max(mix(1.0, square, smoothstep(0.3, 1.0, camLen)), uEdgeWidthK);
  }
#ifdef MOSS
  // lumps, not cones: every ring corner gets its own radius +-15 %
  float lump = 1.0 + (grassHash(iIdx, aBlade * 12.0 + aFan, 9.71).x - 0.5) * 0.3;
#else
  float lump = 1.0;
#endif
  float taper =
      mix(mix(1.0, uTaper, min(r.up, 1.0)) * (1.0 - smoothstep(uTipTaperFrom, 1.0, r.up)),
          1.0 - min(r.up, 1.0), bl.linT);
#ifdef REAL_GRASS_SHAPE
  /* RL2.2 CP2.2: the belly profile - narrow at the root, widest at uWidthProf.x,
   * pinched to a point from uWidthProf.z. It MULTIPLIES the taper above, which
   * stays the ceiling: a real blade is never fatter than a live one, so the hard
   * look limits (uBladeMax) and the screen floor keep meaning what they mean.
   * profEps is a guard, not a tunable: the OFF arm is (0, 1, 1, 0) and both
   * smoothsteps would divide by a zero-width range; with rootK 1 and tipK 0 the
   * factor is exactly 1.0 whatever the ramps return. */
  const float profEps = 0.001;
  float belly = smoothstep(0.0, max(uWidthProf.x, profEps), r.up);
  float pinch = smoothstep(min(uWidthProf.z, 1.0 - profEps), 1.0, r.up);
  taper *= mix(uWidthProf.y, 1.0, belly) * (1.0 - pinch * uWidthProf.w);
#endif
  /* X10SEA_R3 R2: the TIP taper drives the last rows to a point, and a row under
   * ~1 px rasterizes as a dotted hairline - the user's "dithered dots on the tip"
   * (a fragment shader cannot fix it: where the triangle misses every MSAA sample
   * there is no fragment at all). Floor the ROW width at half the root's
   * screen-space floor (bladeWidth.glsl's uMinPxWidth, 1.5 px full width) and let
   * the tip fade end the blade by ALPHA instead - `vKeep`/uTipFade, which
   * alpha-to-coverage resolves on WebGPU. */
  taper = max(taper, min(1.0,
      uMinPxWidth * uMinPxScale * 0.5 * max(bl.d, 0.1)
      / max(width * lump * uPxPerMetre, 1e-6)));
  p += fr.right * (position.x * width * lump * taper);
  p += fr.side * (position.z * width * lump * taper);
  p += fr.bendDir * ((fr.sway + fr.curl) * r.bendH * r.bShape);
}

/** Grass only: each fan splays out from the tuft centre, tussocks lean per
 * clump, carpet blades bend outward over the gaps (up^2, so the arc spreads
 * over the upper half instead of folding in the last segment), and every
 * blade droops under its own weight. Moss stubs (stubW) stand upright. */
void bladeTuftOffsets(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
#ifndef MOSS
  float splayC = (0.04 + 0.14 * bl.fh.z) * r.bendH;
  p.xz += fr.face0 * (splayC * r.q2);
  p.y -= splayC * 0.35 * r.q3;
  p.xz += (hash22(bl.cell + 53.7) - 0.5) * uClumpLean * r.bendH * r.q2 * bl.isTussock;
  float carpetBend = mix(uCarpetBend.x, uCarpetBend.y, bl.h.x) * r.bendH * (1.0 - bl.stubW);
  p.xz += fr.face0 * carpetBend * r.q2 * (1.0 - bl.isTussock);
  p.y -= carpetBend * 0.5 * r.q4 * (1.0 - bl.isTussock);
  float u1 = min(r.upB, 1.0);
  float droop = mix(uDroopRange.x, uDroopRange.y, bl.g.z) * r.bendH * mix(u1 * u1, u1, bl.linT) *
      (1.0 - bl.stubW);
  p.y -= droop;
#endif
}

/** Tussocks: scale every row's horizontal offset by the SAME factor so
 * the tip's reach stays within 0.8 x its rise (tip never below ~51 deg). The
 * tip reach is evaluated in closed form at upB = 1.
 * Twin of the forb clamp: inside the `?gNear` taper the GRASS gets the same
 * looser 1.3 x rise (~37 deg floor) - a drooped flat blade seen from the worm
 * cam is a sub-pixel tapered wire that rasterizes as a dotted hairline (the
 * streaks). The gate is the near-arm uniform
 * pair (uEdgeWidthK > 0 AND distance inside the taper), continuous in d, so
 * flags-off takes the false branch: byte-identical. */
void bladeConeClamp(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
#ifndef MOSS
  float grassGate = step(1e-4, uEdgeWidthK) * (1.0 - smoothstep(uNearBoost.z, uNearBoost.w, bl.d));
  if (bl.isTussock > 0.5 || grassGate > 0.0) {
    vec2 capRoot = bl.xz + fr.face0 * uTuftR;
    float splayTip = (0.04 + 0.14 * bl.fh.z) * r.bendH;
    float bendTip = (fr.sway + fr.curl) * r.bendH;
    vec2 clumpTip = (hash22(bl.cell + 53.7) - 0.5) * uClumpLean * r.bendH;
    vec2 tipOff = fr.face0 * splayTip + fr.bendDir.xz * bendTip + clumpTip;
    float droopTip = mix(uDroopRange.x, uDroopRange.y, bl.g.z) * r.bendH * (1.0 - bl.stubW);
    float riseTip = bl.leafRoot + mix(bl.stemH, bl.height * bl.cosLean, 1.0) -
        abs(bendTip) * 0.3 - splayTip * 0.35 - droopTip;
    float limTip = max(mix(0.8, 1.3, grassGate) * max(riseTip, 0.0), r.width);
    float kc = pow(1.0 + pow(length(tipOff) / max(limTip, 1e-5), 3.0), -1.0 / 3.0);
    p.xz = capRoot + (p.xz - capRoot) * kc;
  }
#endif
}

/** The rise rate d(y)/dt of the blade axis at row fraction `up`. Pulled out of
 * bladeRiseY for CP2.2b so the shading normal and the rise cannot drift apart -
 * the normal needs the tangent of the same curve the position comes from.
 * CP2.2d: `bl.cosLean` is the cached cosine (bladeLeafFrame), so the two callers
 * of this - the rise and the normal - no longer each pay a `cos` per vertex. */
float bladeRiseSlope(Blade bl, float up) {
  return mix(mix(bl.stemH, bl.height * bl.cosLean, smoothstep(0.0, 0.45, up)),
             bl.height * bl.cosLean, bl.linT);
}

/** The vertical rise, computed BEFORE the clamp (it must not see the clamp's
 * input) and added after it. A leaf's rise rate goes from its stem's speed to
 * its lean line over the first 45 % (no crease at the joint). */
float bladeRiseY(Blade bl, BladeFrame fr, BladeRow r) {
  float riseSlope = bladeRiseSlope(bl, r.up);
  return bl.leafRoot + riseSlope * r.up -
      abs((fr.sway + fr.curl) * r.bendH) * 0.3 * mix(r.bShape * r.up * r.up, r.up, bl.linT);
}

/** After the clamp: a leaf curves out of its stem (quadratic reach, C1 at the
 * root), a uCrossShare of tussock blades lean at uCrossLeanDeg so fans cross
 * their neighbours (added after the clamp on purpose: it is an intentional lean,
 * the clamp only stops accidental near-flat straw), and a leaf droops. */
void bladeLeanAfterClamp(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
  p.xz += fr.face0 * (bl.height * mix(r.up, r.up * r.up, bl.isLeaf) * sin(bl.lean));
  float crossW = step(1.0 - uCrossShare, bl.k.w) * bl.isTussock;
  float crossAng = crossW * radians(mix(uCrossLeanDeg.x, uCrossLeanDeg.y, fract(bl.k.w * 7.13)));
  p.xz += fr.face0 * (r.bendH * sin(crossAng) * r.up);
  p.y -= r.bendH * (1.0 - cos(crossAng)) * r.up;
  p.y -= bl.isLeaf * uLeafDroop * bl.height * r.up * r.up;
  /* A kink (arm `?gKink=1`): a blade's axis is not a straight line. sin(up*pi)
   * is zero at root and tip, so the arc attaches C0-continuous at both ends,
   * and the reach is per blade from its own cell hash. It runs AFTER the cone
   * clamp on purpose - like the crossing lean, it is an intentional bend, and
   * the clamp exists to stop accidental near-flat straw. */
  if (uKink > 0.0) {
    float arc = sin(min(r.upB, 1.0) * 3.1415927) * (hash12(bl.cell + 7.7) - 0.5);
    p.xz += fr.bendDir.xz * (arc * uKink * r.bendH);
  }
#ifdef REAL_GRASS_SHAPE
  /* RL2.1 CP2.1 arch: a parabola whose tip hangs `bl.arch` of the length below
   * the top, along the blade's own bend direction, so the sward arches WITH the
   * wind. The 0.5 lift keeps the curve near the blade's length (a bigger lift
   * makes the sward read shorter than it is). */
  float arch = bl.arch;
  /* RL2.1b (planner 05:30, user: "90% of the grass lies down the same way"): the arch
   * follows the blade's OWN hashed yaw (bl.lodgeYaw, drawn for every blade), with a
   * quarter of the wind's bend mixed in so a breeze still leans the sward a little.
   * fr.bendDir alone is one direction for the whole field - a comb.
   * CP2.2d: the vector itself is built once in bladeFrame (fr.archDir) because
   * bladeNormal needs the identical value; this stage no longer pays the
   * normalize/cos/sin a second time. */
  vec2 archDir = fr.archDir;
  p.xz += archDir * (arch * bl.height * r.up * r.up);
  p.y -= 0.5 * arch * bl.height * r.up * r.up;
  /* RL2.1 CP2.1 lodge: a rigid rotation of the blade about its ROOT into its own
   * hashed yaw - sin/cos of the same angle, so the tip stays exactly one blade
   * length from the root. It runs after the cone clamp on purpose: like the
   * crossing lean above it is an intentional lie-down, not accidental straw. */
  float lr = bl.lodgeRad;
  p.xz += vec2(cos(bl.lodgeYaw), sin(bl.lodgeYaw)) * (sin(lr) * r.bendH * r.up);
  p.y -= r.bendH * (1.0 - cos(lr)) * r.up;
#endif
}

/** Stage 8 entry: the world position of this vertex. */
vec3 bladeVertex(Blade bl, BladeFrame fr, BladeRow r) {
  vec3 p = bladeRootPoint(bl, fr);
  bladeBodyOffset(bl, fr, r, p);
  bladeTuftOffsets(bl, fr, r, p);
  float riseY = bladeRiseY(bl, fr, r);
  bladeConeClamp(bl, fr, r, p);
  p.y += riseY;
  bladeLeanAfterClamp(bl, fr, r, p);
  return p;
}
