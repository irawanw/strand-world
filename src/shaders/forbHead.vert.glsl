/* forbHead.vert.glsl - place the real-geometry daisy head (nearHeadGeometry.ts)
 * on a live forb instance, welded to the same stem tip the card head occupies.
 *
 * Spaces: world for the output; the template's own head frame (disc plane XY,
 *   +Z = the disc's face normal, unit = head radius) is mapped by
 *   headFrame()/makeStem() from shaders/forb/headFrame.glsl - the very functions
 *   forb.vert.glsl uses for the card, which is what makes the two interchangeable
 *   (docs/G12_FLOWERS.md 4: the hand-over must not move the head).
 * Per-instance attributes: the forb instance block, identical to forbTemplate's
 *   (aXZ, aBase(y,yaw,leafN,stemN), aSize(leafLen,stemH,headD,colourJit),
 *   aNrm, aSeed(packed species+seed), aIdx = stem*uHeadQuads) so the system can
 *   copy a picked plant straight out of the forb buffers.
 * Per-vertex attributes: aLayer (0 disc, 1 lower ray florets, 2 upper, 3 the
 *   collar, 4 the calyx cup, 5 the rim bullets), aPetal, aT (0 root -> 1 tip;
 *   disc: 0 rim -> 1 pole; collar/calyx/bullets: 0 inner/base -> 1 outer/tip),
 *   aAzim (0..1 around the head), aSide (-1..1 across a petal; for a bullet
 *   +-1 / +-2 picks the crossed quad and the side of it).
 * Uniforms (beyond the shared U bundle: key/sky/fog/cloud/wind/time):
 *   uFade (fromM, toM)     the cross-dissolve band with the card head
 *   uActive                armed flag x AGL fade: 0 hides the whole draw
 *   uDome (radiusFrac, liftFrac, floretsAround, floretRows)
 *   uPetalA (petalsLower, petalsUpper, rootFrac, lengthFrac)
 *   uPetalB (arcFrac, droopFrac, widthFrac, lowerDropFrac)
 *   uPetalC (yawJitter, lengthJitter, droopJitter, upperScale) the per-ray
 *     variation: droopJitter is a SIGNED spread about 1, so above 1.0 some rays
 *     rise instead of hanging, and upperScale is the whole upper layer's size -
 *     an unpacked uPetalC collapses the second ring to a point
 *   uCollar (innerR, outerR, zInner, zOuter) the cone under the disc
 *   uCalyx (topR, stemR, zTop, zStem) the cup that joins head to stem
 *   uUpperLift           the upper floret layer's root height, / head radius
 *   uPetalD (rollJitterRad, curlFrac, grooves, tipRound) - roll and curl shape
 *     the strap here; grooves and tipRound are the fragment shader's
 *   uPetalW (rootWidth, pinchT, wideT, tipTaper) the leaf-shaped width curve,
 *   uPetalNotch (share, depth) the MESH's own tip cut - the card keeps uDaisyJ.z
 *   uShingle             per-petal tip stagger, / head radius (petalShingleFrac)
 *   uPetalE (pitchMinDeg, pitchMaxDeg, foldFrac, foldMaxFrac) the ray's own
 *     pitch about its root, and how deep its V-fold is (a share uPetalF.y of
 *     the rays take the deeper fold and read edge-on)
 *   uPetalF (waveFrac, foldMoreShare) the along-length edge wave, / head radius
 *   uDomeSuperP     the disc's superellipse exponent (> 2 = flat top, steep rim)
 *   uBullet (count, sizeFrac, leanRad, baseRad) the ring of real bullets on the
 *     rim: each axis stands baseRad off the outward radial, tipped by leanRad
 *   uMinY                  the sea foot: a plant under it draws nothing
 *   uDbg (from the chunk)  ?dandbg=1 forces plausible plant sizes.
 * Outputs: vWorld/vNormal world, vUv (petal: (across, along); disc: a position
 *   in disc-radius units), vLayer, vShade the per-petal brightness, vNotch,
 *   vViewZ, vKeep the dissolve weight, vHeadDist the PLANT distance (the card
 *   reads the same one).
 * Invariants:
 *   - a plant with no stem draws nothing (the card's own rule: a head sits on a
 *     stem), so the mesh can never grow a floating head;
 *   - the petal rebuild here reproduces nearHeadGeometry.ts's unit shape
 *     exactly, then adds the per-instance hash jitter: change one, change the
 *     other and the unit test;
 *   - the hashes key on (aSeed, aPetal, aLayer), so a head keeps its petals
 *     while it moves through the instance buffers (the B2 identity rule);
 *   - `position` is never read (the shape is rebuilt per instance).
 * How to change safely: proportions are NEAR_HEAD_V1 numbers arriving as
 *   uniforms; never hard-code one here. */
#include "lib/hash.glsl"
#include "lib/wind.glsl"

attribute float aLayer;
attribute float aPetal;
attribute float aT;
attribute float aAzim;
attribute float aSide;

/* aXZ/aBase/aSize/aNrm/aSeed/aIdx are declared by forb/headFrame.glsl (the
 * same instance block forbTemplate feeds the card). headFrame()/stemIndex()
 * also read aPart, which this mesh has only one value of. */
const float aPart = 2.0;
/* The shared ground frame, stem line and disc basis. It reads the attributes
 * declared above, so it comes after them. */
#include "forb/headFrame.glsl"

uniform vec2 uFade;
uniform float uActive;
uniform vec4 uDome;
uniform vec4 uPetalA;
uniform vec4 uPetalB;
uniform vec4 uPetalC;
/* The two parts under the head, all / head radius (config/forbNearHead.ts). */
uniform vec4 uCollar;
uniform vec4 uCalyx;
uniform float uShingle;
uniform float uUpperLift;
uniform vec4 uPetalW;
uniform vec2 uPetalNotch;
uniform vec4 uPetalD;
uniform float uShadeJit;
uniform float uMinY;
/* The ray's own shape terms (config/forbNearHead.ts): pitch window in degrees,
 * the two fold depths, the edge wave and the share of hard-folded rays. */
uniform vec4 uPetalE;
uniform vec2 uPetalF;
/* The disc's superellipse exponent, and the rim-bullet ring. */
uniform float uDomeSuperP;
uniform vec4 uBullet;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vLayer;
varying float vShade;
varying float vNotch;
varying float vViewZ;
varying float vKeep;
varying float vHeadDist;
/* The petal's azimuth (0..1) drives the overlap band in the fragment shader;
 * vAcross/vFaceN carry the head's own basis so the fragment shader can tilt the
 * normal ACROSS a groove or across a disc floret: vAcross is a petal's across
 * direction (the disc: its u axis) and cross(vFaceN, vAcross) the second
 * in-plane axis. */
varying float vAzim;
varying vec3 vFaceN;
varying vec3 vAcross;
/* vRadial is the ray's / bullet's own outward direction in world space (the
 * dome has to cast onto them); vCast is (side, width) of the band where the
 * NEXT ray lies over this one, in across-units - the overlap shade the fragment
 * shader paints, since a real crossing cannot be depth-tested at card depth. */
varying vec3 vRadial;
varying vec2 vCast;
/* vArcK is the disc's meridian ARC LENGTH to this ring over its PLAN radius to
 * the same ring: the floret lattice is painted in arc length, because the steep
 * flank near the rim otherwise compresses every bullet radially and the cells
 * read as long fish scales (the 11-07 review). 1.0 at the pole. */
varying float vArcK;

#include "forb/headDiscCap.glsl"

/** One ray floret (aLayer 1/2): a strap that leaves the dome at its OWN pitch
 * and folds. RANDOM PITCH FROM THE ROOT is the rule the photos force - every
 * ray picks an angle in (uPetalE.x, uPetalE.y) from its own hash and the WHOLE
 * strap rotates about the tangent at its root, so neighbours really pass over
 * and under one another instead of lying in one plane. In the strap's own frame
 *   x(t) = len t,  h(t) = arc sin(pi sb) - droop sb^3 + shingle t + curl t^3,
 * with sb = clamp(2t-1,0,1) (the bend lives in the outer half), so dh/dt is
 * exact and the surface normal is cross(dP/dt, across) - a real normal from the
 * arc, which is what lets the sun fall ACROSS the petal instead of painting it
 * one flat tone (the card fakes this with a bent normal).
 * The FOLD is a shallow V along the midrib: the midrib sinks by fold * w, which
 * adds the constant across tilt dz/d(side) = fold to that normal, so the two
 * halves of one ray catch different light; a share uPetalF.y of the rays take
 * the deeper fold (uPetalE.w) and read almost edge-on. The edges WAVE along the
 * length by uPetalF.x (one and a half periods per ray, phase from the hash).
/* One ray floret's own parameters: everything the shape needs that does NOT
 * vary along the strap. The hashes key on (aSeed, aPetal, aLayer), so a head
 * keeps its florets while it moves through the instance buffers. */
struct RayParams {
  vec3 dirR; // the strap's own outward direction
  vec3 dirX; // and the across direction (cross(faceN, dirR))
  float sc; // the layer's linear scale
  float zOff; // the layer's root height above/below the disc plane
  float yaw; // its ray angle, jitter included
  float len; // its length, jitter included
  float droop; // its own droop, signed spread about the config value
  float shingle; // the alternating tip lift
  float pitch; // its rigid rotation about the root, radians
  float fold; // the depth of its V-fold
  float roll; // its roll per unit length along the strap
  float curlAmp; // its tip curl
  float h1; // kept for the paint terms (shade, cast side)
  float h2; // kept for the paint terms (shade, cast side)
  float h5; // the fold share and the edge-wave phase
};

void rayParams(HeadFrame hf, out RayParams rp) {
  float lower = aLayer < 1.5 ? 1.0 : 0.0;
  float nP = lower > 0.5 ? uPetalA.x : uPetalA.y;
  rp.sc = lower > 0.5 ? 1.0 : uPetalC.w;
  rp.zOff = lower > 0.5 ? -uPetalB.w : uUpperLift;
  float halfStep = lower > 0.5 ? 0.0 : 0.5 / nP;
  /* the per-head key. hashCell() FLOORS its input and aSeed is packed as
   * floor = species, fract = the plant's own 0..1 seed, so hash12(vec2(aSeed,
   * ...)) hashed the same cell for every daisy on the patch - identical petals
   * everywhere (lab.html?seed=0.2 vs seed=0.8). fract()
   * *4096 hands the hash 12 integer bits of the seed; the species is already
   * separate here, since only the daisy wears this mesh. */
  float seedKey = fract(aSeed) * 4096.0;
  rp.h1 = hash12(vec2(seedKey, aPetal * 1.31 + aLayer * 37.0));
  rp.h2 = hash12(vec2(seedKey, aPetal * 2.17 + aLayer * 19.0 + 5.0));
  float h4 = hash12(vec2(seedKey, aPetal * 5.31 + aLayer * 13.0 + 7.0));
  rp.h5 = hash12(vec2(seedKey, aPetal * 7.77 + aLayer * 29.0 + 3.0));
  rp.yaw = ((aPetal + halfStep) / nP) * 6.2831853 + (rp.h1 - 0.5) * uPetalC.x;
  rp.len = uPetalA.w * rp.sc * (1.0 + (rp.h2 - 0.5) * uPetalC.y);
  // signed spread about 1 (uPetalC.z > 1 makes a ray RISE): the mean is 1, so
  // the CPU's unjittered unit shape still matches what the mean ray does
  rp.droop = uPetalB.y * rp.sc * (1.0 + (rp.h1 - 0.5) * 2.0 * uPetalC.z);
  /* The CPU's alternating tip lift (nearHeadGeometry.ts): overlapping straps
   * must never be coplanar. Odd rays lift, even rays sink, and a per-petal hash
   * (0.7..1.3) breaks the regular zigzag; its mean is 1, which is the amplitude
   * the CPU template bakes, so the mean shape still matches. */
  float hs = hash12(vec2(0.5, aPetal * 4.77 + aLayer * 71.0 + 3.0));
  rp.shingle = (mod(aPetal, 2.0) - 0.5) * 2.0 * uShingle * (0.7 + 0.6 * hs);
  rp.dirR = hf.tA * cos(rp.yaw) + hf.tB * sin(rp.yaw);
  rp.dirX = cross(hf.faceN, rp.dirR);
  /* RANDOM PITCH: this strap's own angle from the config window, applied as a
   * rigid rotation of (x, h) about the root point. */
  rp.pitch = radians(mix(uPetalE.x, uPetalE.y, h4));
  // the fold: most rays a shallow V, a share folded deep enough to read edge-on
  rp.fold = mix(uPetalE.z, uPetalE.w, step(1.0 - uPetalF.y, rp.h5));
  /* Per-petal roll about the petal's OWN long axis (uPetalD.x, on the same hash
   * as the brightness jitter so a rolled ray also catches its own light) and a
   * curl in the last quarter whose sign alternates by ray (uPetalD.y). */
  rp.roll = uPetalD.x * (rp.h2 - 0.5);
  rp.curlAmp = uPetalD.y * rp.sc * (rp.h1 - 0.5) * 2.0;
}

void rayFloret(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  RayParams q;
  rayParams(hf, q);
  float cp = cos(q.pitch);
  float sp = sin(q.pitch);
  /* Every strap is its own leaf: width and length carry their own hash (+-20 %
   * wide, +-15 % long) and the roll rides on the width hash, because a crown of
   * identical straps reads as a plastic daisy (the 11-07 review). The CPU
   * template keeps the MEAN, exactly as it does for pitch, fold and wave. */
  float sHash = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 7.7 + aLayer * 13.0));
  float lHash = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 2.9 + aLayer * 31.0));
  float len = q.len * (0.85 + 0.3 * lHash);
  /* The same LEAF curve the CPU baked (petalWidthProfile in
   * nearHeadGeometry.ts): almost full width out of the disc (uPetalW.x), full at
   * uPetalW.z, tapering to uPetalW.w at the tip. The round tip is cut in the
   * fragment shader, so the silhouette cannot facet with petalSegments. */
  float sw = clamp(aT / max(uPetalW.z, 1e-3), 0.0, 1.0);
  float st = clamp((aT - uPetalW.z) / max(1.0 - uPetalW.z, 1e-3), 0.0, 1.0);
  float w = uPetalB.z * q.sc * (0.8 + 0.4 * sHash)
    * mix(uPetalW.x, 1.0, smoothstep(0.0, 1.0, sw))
    * min(1.0, aT / max(uPetalW.y, 1e-3))
    * mix(1.0, uPetalW.w, smoothstep(0.0, 1.0, st));
  /* The bend lives in the OUTER half only (petalBend in nearHeadGeometry.ts,
   * sb = clamp(2t-1,0,1)): the inner half is flat on the disc, so the ray leaves
   * the head level and turns near the end. dsb/dt = 2 inside the band, which is
   * what keeps dh/dt exact and the normal real. Roll rotates the cross-section
   * in the (across, faceN) plane about dirR; curl is curlAmp * t^3. */
  float sb = clamp(2.0 * aT - 1.0, 0.0, 1.0);
  float arc = uPetalB.x * q.sc;
  float dh = 2.0 * (3.1415927 * arc * cos(3.1415927 * sb) - 3.0 * q.droop * sb * sb)
    + q.shingle + 3.0 * q.curlAmp * aT * aT;
  float hL = arc * sin(3.1415927 * sb) - q.droop * sb * sb * sb + q.shingle * aT
    + q.curlAmp * aT * aT * aT;
  float roll = q.roll * aT * (0.7 + 0.6 * sHash);
  vec3 offDir = q.dirX * cos(roll) - hf.faceN * sin(roll);
  float edge = step(0.5, abs(aSide));
  float sink = (1.0 - edge) * (-q.fold * w);
  float wave = edge * uPetalF.x * sin(6.2831853 * (1.5 * aT + q.h5));
  // the root radius is the SAME for both layers and sits INSIDE the disc rim,
  // below the dome's surface there; the collar (aLayer 3) plugs what is left.
  p = c + (q.dirR * (uPetalA.z + (len * aT * cp + hL * sp))
    + hf.faceN * (len * aT * sp + hL * cp + q.zOff)) * r
    + offDir * ((aSide * w + wave) * r) - hf.faceN * (sink * r);
  vec3 dP = q.dirR * (len * cp + dh * sp) + hf.faceN * (len * sp + dh * cp);
  // the V's constant across tilt: dz/d(side) = fold, so each half leans
  n = normalize(cross(dP, offDir) - sign(aSide + 1e-6) * q.dirX * q.fold);
  vUv = vec2(aSide, aT);
  vAzim = q.yaw / 6.2831853;
  vFaceN = hf.faceN;
  vAcross = offDir;
  // straps tilted differently catch different light (the card's own rule)
  vShade = 1.0 - uShadeJit * (q.h2 - 0.5);
  /* Only petalNotchShare of the rays get a cut tip and it bites petalNotchDepth:
   * the card's uDaisyJ.z notch (share 1, its own depth) pulled every tip centre
   * down until the round M went flat and the whole crown read as square cuts. */
  float h3 = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 3.11 + aLayer * 53.0 + 11.0));
  vNotch = step(h3, uPetalNotch.x) * uPetalNotch.y;
  vRadial = q.dirR;
  // which edge the next ray lies over, and how wide that band is
  vCast = vec2(mix(-0.62, 0.62, step(0.5, q.h2)), 0.3 + 0.4 * q.h1);
}

/** The rim bullets (aLayer 5): `uBullet.x` short rounded cylinders standing on
 * the dome's rim, two crossed quads each, which is what breaks the dome's smooth
 * silhouette into the bumpy edge both photos show (the fragment shader paints
 * the disc's florets, but a smooth rim reads as a printed saucer). The rim of a
 * superellipse with p > 2 is nearly vertical, so a bullet's axis stands
 * uBullet.w off the outward radial (up and out) and each HEAD tips its whole
 * ring up to +-(uBullet.z) about that; the height is 0.7..1.3 x uBullet.y, and
 * aSide +-1 / +-2 picks the crossed quad and the side of it. */
void bulletRing(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dirR = hf.tA * cos(az) + hf.tB * sin(az);
  float hs = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 11.7 + 5.0));
  float hl = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 17.3 + 9.0));
  float size = uBullet.y * (0.7 + 0.6 * hs);
  // the config's base lean is "up and out"; the window lets a head tip its ring
  float lean = uBullet.w + mix(-uBullet.z, uBullet.z, hl);
  vec3 axis = normalize(dirR * cos(lean) + hf.faceN * sin(lean));
  vec3 u = normalize(cross(hf.faceN, dirR));
  vec3 perp = abs(aSide) < 1.5 ? u : normalize(cross(axis, u));
  /* The base sits ON the dome's flank, not below it: the meridian is
   * (r/R)^p + (z/H)^2 = 1, so at radius fraction f the height parameter is
   * t = (1 - f^p)^(1/p). Basing them at a fixed low z left them floating inside
   * the flank, where they read as little crosses stuck on the side. */
  float pExp = max(uDomeSuperP, 2.0);
  float f = 0.98;
  float tBase = pow(max(0.0, 1.0 - pow(f, pExp)), 1.0 / pExp);
  vec3 base = dirR * (uDome.x * f) + hf.faceN * (uDome.y * tBase);
  /* a ROUNDED cap, not a flat cross: the flank normal is radial at the base and
   * turns to the bullet's own axis at the tip, so the crossed pair shades as a
   * short cylinder with a domed top instead of two flat cards. */
  n = normalize(perp * sign(aSide) * (1.0 - aT * 0.7) + axis * (0.35 + aT * 0.9));
  vUv = vec2(0.0, aT);
  vShade = 0.9 + 0.2 * hs;
  vNotch = 0.0;
  // for a bullet vAcross carries its AXIS, which is what the fragment shader
  // leans the flat crossed-quad flank toward (uBulletNormalK)
  vAcross = axis;
  vFaceN = hf.faceN;
  vRadial = dirR;
  vCast = vec2(0.0, 0.0);
}

/** The collar (aLayer 3): the shallow cone UNDER the disc but facing UP, because
 * it is the plate that fills the gaps between the ray roots when the head is
 * seen from above. For a surface of revolution (dir*rad(t), z(t)) the normal is
 * normalize(faceN*drad/dt - dir*dz/dt) - up and slightly inward. */
void collarRing(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dir = hf.tA * cos(az) + hf.tB * sin(az);
  float rad = mix(uCollar.x, uCollar.y, aT);
  float z = mix(uCollar.z, uCollar.w, aT);
  p = c + (dir * rad + hf.faceN * z) * r;
  n = normalize(hf.faceN * (uCollar.y - uCollar.x) + dir * (uCollar.w - uCollar.z));
  vUv = vec2(0.0, aT);
  vAzim = aAzim;
  vFaceN = hf.faceN;
  vAcross = dir;
  vShade = 1.0;
  vNotch = 0.0;
  vRadial = dir;
  vCast = vec2(0.0, 0.0);
}

/** The calyx (aLayer 4): the receptacle cup, aT 0 at the collar's underside and
 * 1 at the stem top, narrowing as it drops. Each bract carries its own
 * brightness, so the cup is not one printed cone. */
void calyxCup(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dir = hf.tA * cos(az) + hf.tB * sin(az);
  float rad = mix(uCalyx.x, uCalyx.y, aT);
  float z = mix(uCalyx.z, uCalyx.w, aT);
  p = c + (dir * rad + hf.faceN * z) * r;
  n = normalize(dir * (uCalyx.z - uCalyx.w) - hf.faceN * (uCalyx.x - uCalyx.y));
  vUv = vec2(0.0, aT);
  vAzim = aAzim;
  vFaceN = hf.faceN;
  vAcross = dir;
  vShade = 0.86 + 0.28 * hash12(vec2(plantKey(), aPetal * 5.7 + 91.0));
  vNotch = 0.0;
  vRadial = dir;
  vCast = vec2(0.0, 0.0);
}

#include "forb/headPlace.glsl"

void main() {
  Frame f = makeFrame();
  // The head sits at the STEM TIP, wind bend included - the same point the card
  // was welded to (forb.vert.glsl headPart, one-card species).
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  vec3 p;
  vec3 n;
  if (aLayer < 0.5) discCap(hf, s.tip, r, p, n);
  else if (aLayer < 2.5) rayFloret(hf, s.tip, r, p, n);
  else if (aLayer < 3.5) collarRing(hf, s.tip, r, p, n);
  else if (aLayer < 5.5) bulletRing(hf, s.tip, r, p, n);
  else calyxCup(hf, s.tip, r, p, n);
  vLayer = aLayer;

  // A head needs a stem (the card's `alive` rule) and a seat above the sea foot.
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  float d = distance(aXZ, cameraPosition.xz);
  /* The cross-dissolve with the card: 1 while the head is close enough to study,
   * 0 at the outer edge of the band. forb.frag gives up the complementary set of
   * bayer pixels, so the two draws sum to exactly one head. */
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, d));
  vHeadDist = d;

  headPlace(p, n);
}
