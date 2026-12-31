/* forbHeadDandelion.vert.glsl - place the real-geometry dandelion pompom
 * (nearHeadDandelionGeometry.ts) on a live forb instance, welded to the same
 * stem tip the card head occupies.
 *
 * The shape is docs/G12_REFERENCE_PASS.md "Dandelion: round 2 after the rebuild":
 *   ONE spiral of strap florets, all rooted on a small receptacle, each tip
 *   CHOSEN FIRST on a flattened envelope (equal-area in phi, so no rings and no
 *   pole hole) and the strap drawn to it as a quadratic Bezier whose arch flips
 *   sign from the rim (up, so the skirt droops) to the pole (away from the axis,
 *   so the tips return inward and close the knot). Width, arch and colour are
 *   smooth functions of the slot's u - there are no zones any more.
 * Spaces: world for the output; the template's own head frame (the head's plane
 *   is XY, +Z = the head's axis, unit = head radius), mapped by headFrame() and
 *   makeStem() from shaders/forb/headFrame.glsl - the very functions the card and
 *   the daisy mesh use, so the hand-over cannot move the head.
 * Per-instance attributes: the forb instance block, identical to forbTemplate's
 *   (aXZ, aBase, aSize, aNrm, aSeed, aIdx = stem * uHeadQuads).
 * Per-vertex attributes: aKind (0 strap, 1 stigma thread, 2 body, 3 bract),
 *   aStrap (its
 *   index in its own spiral; the BODY reads it as its azimuth, radians), aT
 *   (0 foot .. 1 tip; on the body, the ring from pole to rim), aSide (-1..1
 *   across, unused on the body).
 * Uniforms (beyond the shared U bundle that headFrame.glsl declares):
 *   uFade (fromM, toM)   the cross-dissolve band with the far card
 *   uActive              armed flag x AGL fade: 0 hides the whole draw
 *   uCount (straps, threads, -, -)  the two spirals
 *   uEnv (Rxy, Rz, z0, phiMaxDeg)   the envelope the tips land on
 *   uPow the spiral's density law (the SAME law the builder applies - it was once
 *     CPU-only, which silently doubled the rim spacing in the render), uKnotSink
 *     how far the envelope drops at the pole (item 3)
 *   uRec (receptacleR, receptacleZ, receptacleH, footPow) the dome the feet sit on
 *     (footR = receptacleR * u^footPow)
 *   uWidth (widthPole, widthMid, widthRim, rootK) the three-stop width curve
 *   uBulge (bulgeRim, bulgePole, knotU, gutter) the arch and the free gutter
 *   uThread (lengthFrac, phiMaxDeg, footK, footSink) the stigma threads: each one
 *     stands through the envelope at its own phi, foot under it, tip past it
 *   uShape (threadWidth, threadBulge, goldenAngle, -)
 *   uJit (yawRad, tipPhiDeg, tipRadiusK, bulgeK), uRoll (rollRad) and uShadeJit:
 *     the per-plant spread, mean 0
 *   uBody (radiusFrac, liftFrac, taperFrac, depthFrac) the head's own body,
 *     uBodyBase the height of its equator
 *   uMinY                the sea foot: a plant under it draws nothing
 *   uDbgHead             ?nhDbg=1: paint the normals instead
 * Outputs: vWorld/vNormal/vViewZ/vKeep/vUv (across, along) as every veg material
 *   wears, plus vU (the strap's place on the head, the colour ramp's axis),
 *   vKind, vShade (the per-floret brightness), vHue (the per-floret colour hash
 *   the painter pulls toward orange) and vHeadDist (the PLANT distance, the same
 *   number the card reads).
 * Invariants:
 *   - a plant with no stem draws nothing (the card's rule), so the mesh can never
 *     grow a floating head;
 *   - this rebuild reproduces nearHeadDandelionGeometry.ts's unit shape and then
 *     adds the hash jitter: change one, change the other and the unit test;
 *   - the hashes key on plantKey() (the per-plant part of aSeed) and aStrap, so a
 *     head keeps its florets while it moves through the instance buffers, and no
 *     two plants of a species get the same pompom;
 *   - `position` is never read (the shape is rebuilt per instance).
 * How to change safely: proportions are NEAR_HEAD_DANDELION_V1 numbers arriving
 *   as uniforms; never hard-code one here. */
#include "lib/hash.glsl"
#include "lib/wind.glsl"

attribute float aKind;
attribute float aStrap;
attribute float aT;
attribute float aSide;

/* aXZ/aBase/aSize/aNrm/aSeed/aIdx are declared by forb/headFrame.glsl (the same
 * instance block forbTemplate feeds the card). headFrame()/stemIndex() also read
 * aPart, which this mesh has only one value of. */
const float aPart = 2.0;
#include "forb/headFrame.glsl"

uniform vec2 uFade;
uniform float uActive;
uniform vec4 uCount;
uniform vec4 uEnv;
uniform float uPow;
uniform float uKnotSink;
uniform vec4 uRec;
uniform vec4 uWidth;
/* round 3 item 2: the knot's own law - (knotStraps, footR, tipR0, tipR1) and
 * (topZ, bulge, width, tipTaper). Below knotStraps a slot stops following the
 * envelope and becomes part of the closed bud. */
uniform vec4 uKnot;
uniform vec4 uKnotB;
/* round 3 items 3 and 5: (tipJitLo, rollMidExtra, rollBandLo, rollBandHi) - the
 * tip jitter's growth with u, and the middle band's extra roll. */
uniform vec4 uJitB;
// round 3 item 7: the thread control point's tangential offset (the hook)
uniform float uThreadHook;
/* round 5 "Bracts": (count, innerCount, footR, footZ), (innerTipR, innerTipZ,
 * outerTipR, outerTipZ) and (innerWidth, outerWidth, bulge, brownFrom). A bract is
 * a strap of a kind of its own in this same draw - no new draw call. */
uniform vec4 uBract;
uniform vec4 uBractB;
uniform vec4 uBractC;
/* round 5 item b: a knot strap's LENGTH jitter, so the bud's edge is ragged */
uniform float uKnotLenJit;
uniform vec4 uBulge;
uniform vec4 uThread;
uniform vec4 uShape;
uniform vec4 uJit;
uniform float uRoll;
uniform float uShadeJit;
uniform vec4 uBody;
uniform float uBodyBase;
uniform float uMinY;

varying vec3 vWorld;
varying vec3 vNormal;
// the strap's own across direction, world: the ridge grooves lean the normal this way
varying vec3 vAcross;
varying vec2 vUv;
varying float vU;
varying float vKind;
varying float vShade;
varying float vHue;
varying float vViewZ;
varying float vKeep;
varying float vHeadDist;
#include "forb/headPlace.glsl"

float smooth01(float a, float b, float x) {
  float k = clamp((x - a) / max(b - a, 1e-6), 0.0, 1.0);
  return k * k * (3.0 - 2.0 * k);
}

/* one vertex's place on the strap it belongs to, in the HEAD's own frame (unit
 * = head radius), with the two numbers the painter needs. */
struct Strap {
  vec3 local; // its position
  vec3 nLocal; // the strap's face normal
  vec2 dirXY; // the strap's radial direction, in the head's plane
  vec2 tang; // and the tangential one, across the strap
  float u; // its place along the head: 0 pole, 1 rim
  float shade; // the per-floret brightness
  float hue; // the per-floret colour hash, 0..1 (0 on the body)
  vec3 acrossL; // the ROLLED across direction in the head frame (the ridge grooves)
};

/** One vertex of the head's body: the plug under the knot (aT > 0 the dome the
 * straps' feet stand on, aT < 0 the underside that narrows toward the stem), so a
 * gap between two florets shows the body's shadow instead of the sky behind the
 * head. The CPU emits it (nearHeadDandelionBody.ts, KIND_BODY); this only maps it
 * through the head frame, so no jitter here - the body is the same for every
 * plant. */
Strap buildBody() {
  vec2 dirXY = vec2(cos(aStrap), sin(aStrap));
  float a = max(uBody.x, 0.001);
  vec3 local;
  vec3 nLocal;
  if (aT >= 0.0) {
    float q = clamp(aT, 0.0, 1.0);
    float h = sqrt(max(0.0, 1.0 - q * q));
    local = vec3(dirXY * (a * q), uBodyBase + uBody.y * h);
    // an ellipsoid's normal is (x/a^2, z/b^2): out and up
    nLocal = normalize(vec3(dirXY * (q / a), h / max(uBody.y, 0.001)));
  } else {
    float s = clamp(-aT, 0.0, 1.0);
    /* round 4 item 2: the underside is a CUP now, so the taper may be NEGATIVE -
     * it flares OUT going down and closes the waist. bodySurface's underside
     * branch uses the raw value, so the clamp has to allow it here too. */
    float k = clamp(uBody.z, -1.0, 1.0);
    float d = max(uBody.w, 0.001);
    local = vec3(dirXY * (a * (1.0 - k * s)), uBodyBase - d * s);
    // a cone's normal is constant: (depth, -taper*radius) in the meridian
    nLocal = normalize(vec3(dirXY * d, -k * a));
  }
  /* acrossL is NOT zero: the body has no across direction, but main() normalizes
   * it into vAcross and normalize(vec3(0.0)) is NaN - and NaN * 0 (the isStrap
   * gate in the frag's ridge term) is still NaN, so the body's normal went NaN and
   * it rendered BLACK (the black octagon of the 21:52 top plate). Any unit vector
   * is safe here because the strap-only terms cancel it. */
  return Strap(
      local,
      nLocal,
      dirXY,
      vec2(-dirXY.y, dirXY.x),
      clamp(abs(aT), 0.0, 1.0),
      1.0,
      0.0,
      vec3(1.0, 0.0, 0.0));
}

/** Where a strap or thread STARTS and where it ENDS, in the head's frame: the
 * envelope point at `phi`, then item 3's knot sink, which pulls the pole's tips
 * DOWN by uKnotSink (easing off over knotU) so the knot sits IN the dome instead
 * of standing on it as a chimney in a hole. A strap's foot sits ON the
 * receptacle dome (dan_low); a thread's sits UNDER its own envelope point
 * (threadFootK, threadFootSink), so it stands through the surface it belongs to
 * instead of firing a tube out of the pole. `radiusK` is the per-strap tip-radius
 * jitter. Mirrors dandelionStrapFrame in nearHeadDandelionGeometry.ts. */
void footAndTip(
    in vec2 dir,
    in float u,
    in float phi,
    in bool thread,
    in float radiusK,
    out vec3 foot,
    out vec3 tip) {
  float sink = uKnotSink * (1.0 - smooth01(0.0, uBulge.z, u));
  float envR = uEnv.x * sin(phi);
  float envZ = uEnv.z + uEnv.y * cos(phi) - sink;
  /* round 3 item 2: the first uKnot.x slots are the KNOT, not envelope straps:
   * feet on the receptacle at uKnot.y, tips nested at uKnot.z + uKnot.w * k/N
   * near the top, so they curl IN and roof the pole over. */
  bool knot = !thread && aStrap < uKnot.x;
  float footR = knot
      ? uKnot.y
      : thread
          ? envR * uThread.z
          : uRec.x * pow(u, uRec.w);
  float footZ = knot
      ? uRec.y + uRec.z * sqrt(max(0.0, 1.0 - pow(uKnot.y / uRec.x, 2.0)))
      : thread
          ? envZ - uThread.w
          : uRec.y + uRec.z * sqrt(max(0.0, 1.0 - pow(footR / uRec.x, 2.0)));
  foot = vec3(dir * footR, footZ);
  tip = vec3(
      dir * (knot
                 ? uKnot.z + uKnot.w * aStrap / max(uKnot.x, 1.0)
                 : thread
                       ? envR + uThread.x * sin(phi)
                       : envR * radiusK),
      knot ? uKnotB.x : thread ? envZ + uThread.x * cos(phi) : envZ);
}

/** The strap's width at (u, t), mirroring dandelionStrapPoint's width law: the
 * knot is ONE width (a bud), a thread swells to its club (uShape.w), an envelope
 * strap follows the three-stop curve on u - and all of them narrow over their last
 * stretch (round 3 item 3: dan_rimtip tapers near the end instead of stopping like
 * a paddle; uKnotB.w is that taper). */
float strapWidth(
    float u, float t, bool thread, bool knot, bool bract, bool bInner) {
  float wIn = mix(uWidth.x, uWidth.y, smooth01(0.0, 0.5, u));
  float wOut = mix(uWidth.y, uWidth.z, smooth01(0.5, 1.0, u));
  float spine = bract
      ? (bInner ? uBractC.x : uBractC.y)
      : knot
            ? uKnotB.z
            : thread
                  ? uShape.x * mix(1.0, uShape.w, t)
                  : mix(wIn, wOut, smooth01(0.5, 1.0, u)) *
                        (uWidth.w + (1.0 - uWidth.w) * smooth01(0.0, 0.7, t));
  return spine * (1.0 - uKnotB.w * smooth01(0.82, 1.0, t));
}

/** How far a strap's control point leaves its chord, signed: the rim arches ALONG
 * towardPole (up, so its tip droops), the pole arches against it (away from the
 * axis, so its tip returns inward), and a knot strap always arches against it -
 * that curl IN is what closes the bud (round 3 item 2). */
float strapBulge(float u, bool thread, bool knot, bool bract) {
  return bract
      ? uBractC.z
      : knot
            ? -uKnotB.y
            : thread
                  ? uShape.y
                  : mix(-uBulge.y, uBulge.x, smooth01(0.0, uBulge.z, u));
}

/** A bract ring is a WHORL, not a spiral: evenly spaced, the outer ring sitting
 * between the inner one (dandelionBractFrame in the TS builder). */
float bractYaw() {
  float bIn = max(uBract.y, 1.0);
  float bOut = max(uBract.x - bIn, 1.0);
  return aStrap < bIn
      ? 6.2831853 * (aStrap + 0.5) / bIn
      : 6.2831853 * (aStrap - bIn) / bOut;
}

/** A bract's foot and tip: both rings stand on the same circle just under the
 * receptacle; the inner is the short UPRIGHT cup, the outer the long curl DOWN
 * toward the stem. */
void bractFootTip(in vec2 dir, in bool bInner, out vec3 foot, out vec3 tip) {
  foot = vec3(dir * uBract.z, uBract.w);
  tip = vec3(
      dir * (bInner ? uBractB.x : uBractB.z),
      bInner ? uBractB.y : uBractB.w);
}

/** The per-plant tip LENGTH factor. Round 3 item 3: the rim tips differ by up to
 * 30 % while the middle rows are even, so the spread GROWS with u (uJitB.x of it
 * at the pole). Round 5 item b: a knot strap takes the ragged length instead, so
 * the bud's edge is not a circle. */
float strapRadiusK(bool thread, bool knot, float u, float h2) {
  return thread
      ? 1.0
      : knot
            ? 1.0 + (h2 - 0.5) * uKnotLenJit
            : 1.0 + (h2 - 0.5) * uJit.z * mix(uJitB.x, 1.0, u);
}

/** Rebuild this strap the way nearHeadDandelionGeometry.ts laid it out - the
 * same lines, in the same order - then add the per-plant hash jitter the template
 * cannot carry. Choose the TIP, then draw to it: the tip is where the envelope
 * puts it, never a side effect of an angle. */
Strap buildStrap() {
  bool thread = aKind > 0.5 && aKind < 1.5;
  bool bract = aKind > 2.5;
  float key = plantKey();
  float h1 = hash12(vec2(key, aStrap * 7.1 + aKind * 53.0 + 3.0));
  float h2 = hash12(vec2(key, aStrap * 3.7 + aKind * 91.0 + 17.0));
  float h3 = hash12(vec2(key, aStrap * 11.3 + aKind * 17.0 + 29.0));
  float h4 = hash12(vec2(key, aStrap * 5.9 + aKind * 31.0 + 41.0));
  float h5 = hash12(vec2(key, aStrap * 13.7 + aKind * 7.0 + 61.0));
  float h6 = hash12(vec2(key, aStrap * 17.3 + aKind * 23.0 + 83.0));
  float h7 = hash12(vec2(key, aStrap * 19.7 + aKind * 67.0 + 113.0));
  /* the same density law the CPU builder applies (uPow), so the render and the
   * tested template place the rows in the same way */
  float u = bract
      ? 0.0
      : pow((aStrap + 0.5) / max(thread ? uCount.y : uCount.x, 1.0), uPow);
  bool bInner = aStrap < max(uBract.y, 1.0);
  float yaw = (bract ? bractYaw() : aStrap * uShape.z) + (h1 - 0.5) * uJit.x;
  vec2 dir = vec2(cos(yaw), sin(yaw));
  /* the tip's angle from the axis: equal AREA on the cap, so no rings and no
   * pole hole; a thread is placed over the whole upper dome, linearly. */
  float phi = thread
      ? u * radians(uThread.y)
      : acos(clamp(1.0 - u * (1.0 - cos(radians(uEnv.w))), -1.0, 1.0));
  phi += (h4 - 0.5) * radians(uJit.y);
  /* round 3 item 2: the first uKnot.x slots are the KNOT, not envelope straps. */
  bool knot = !thread && !bract && aStrap < uKnot.x;
  vec3 foot;
  vec3 tip;
  if (bract) bractFootTip(dir, bInner, foot, tip);
  else {
    footAndTip(dir, u, phi, thread, strapRadiusK(thread, knot, u, h2), foot, tip);
  }
  vec3 chord = tip - foot;
  /* the chord's normal in the meridian plane: a horizontal chord gets UP, a
   * vertical one gets the direction toward the axis. */
  vec3 towardPole = normalize(vec3(dir * -chord.z, length(chord.xy)));
  float bulge =
      strapBulge(u, thread, knot, bract) * (1.0 + (h3 - 0.5) * uJit.w);
  vec3 ctrl = foot + chord * 0.5 + towardPole * length(chord) * bulge;
  /* round 3 item 7: the thread's control point also leaves the meridian plane
   * along the TANGENT, which is the hook that bends a rod into a curve. */
  ctrl += vec3(-dir.y, dir.x, 0.0) * (thread ? length(chord) * uThreadHook : 0.0);
  float t = aT;
  // the quadratic Bezier: the tip lands exactly where it was chosen
  vec3 P = mix(mix(foot, ctrl, t), mix(ctrl, tip, t), t);
  vec3 T = normalize(mix(ctrl - foot, tip - ctrl, t));
  float W = strapWidth(u, t, thread, knot, bract, bInner);
  vec3 across = vec3(-dir.y, dir.x, 0.0);
  /* the strap's own pitch: it rotates about its own length, which is the
   * "slightly random tilt" every plate of dan_top shows. Round 3 item 5: the
   * WAIST (u between uJitB.z and uJitB.w) gets uJitB.y of extra roll, so its
   * faces catch the light instead of reading edge-on; 4s(1-s) is a bump that is 0
   * at both ends of the band and 1 at its middle, so the rim's flat, readable
   * skirt and the knot keep their own roll. */
  float s = smooth01(uJitB.z, uJitB.w, u);
  float roll = (h5 - 0.5) * (uRoll + uJitB.y * 4.0 * s * (1.0 - s));
  across = across * cos(roll) + cross(T, across) * sin(roll);
  P += across * (aSide * W * 0.5);
  vec3 nLocal = normalize(cross(across, T));
  // the free gutter: rounded sides from the same two columns of vertices
  nLocal = normalize(nLocal + across * (aSide * uBulge.w));
  /* straps that stand differently catch different light (the card's own rule)
   * and wear a slightly different colour (item 1: vShade the brightness, vHue the
   * pull toward orange, both hashed on the strap, not the pixel). */
  return Strap(P, nLocal, dir, vec2(-dir.y, dir.x), u, 1.0 - uShadeJit * (h6 - 0.5), h7, across);
}

void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  Strap st;
  if (aKind > 1.5 && aKind < 2.5) st = buildBody();
  else st = buildStrap();
  // head frame -> world: XY is the head's plane, +Z its axis
  vec3 radial = hf.tA * st.dirXY.x + hf.tB * st.dirXY.y;
  vec3 across = hf.tA * st.tang.x + hf.tB * st.tang.y;
  vec3 p = s.tip + (radial * st.local.x + across * st.local.y + hf.faceN * st.local.z) * r;
  vec3 n = normalize(hf.tA * st.nLocal.x + hf.tB * st.nLocal.y + hf.faceN * st.nLocal.z);
  vAcross = normalize(hf.tA * st.acrossL.x + hf.tB * st.acrossL.y + hf.faceN * st.acrossL.z);
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  float d = distance(aXZ, cameraPosition.xz);
  /* the cross-dissolve with the far card: forb.frag gives up the complementary
   * set of bayer pixels, so the two draws sum to exactly one head. */
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, d));
  vHeadDist = d;
  vU = st.u;
  vKind = aKind;
  vShade = st.shade;
  vHue = st.hue;
  vUv = vec2(aSide, aT);
  headPlace(p, n);
}
