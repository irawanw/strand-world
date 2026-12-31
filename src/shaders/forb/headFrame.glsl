/* forb/headFrame.glsl - the forb plant's ground frame, its stem line and its
 * head basis, shared by EVERY shader that places a forb part: forb.vert.glsl
 * (leaves, stems, head cards) and forbHead.vert.glsl (the real-geometry near
 * head). The near head must sit exactly where the card head sits, so the
 * placement math exists once, here.
 *
 * The includer declares the attributes this chunk reads (aXZ, aBase, aSize,
 * aNrm, aSeed, aIdx) and must include lib/hash.glsl and lib/wind.glsl first.
 * `aPart` must also exist: forb.vert.glsl declares it as an attribute, the head
 * mesh as a const 2.0 (its vertices are all head vertices).
 *
 * Outputs: Frame (ground frame + one wind sample per plant), Stem (the curved
 * stem line and its tip, wind bend included) and HeadFrame (the disc's face
 * normal and its in-plane axes).
 * Invariants:
 *   - makeStem(f, t) takes t as a PARAMETER, not the aT attribute, so a shader
 *     without aT (the head mesh, which places its own vertices) can ask for the
 *     tip (t = 1) and get the same line the strip drew;
 *   - headFrame() is view-independent except for uHeadNodRad (0 by default);
 *     a head never turns as the viewer walks;
 *   - the per-part hashes are keyed by (plantKey(), stem index + salt), where
 *     plantKey() is the per-plant part of aSeed (the species is f.sp): moving a
 *     plant between buffer slots must not re-roll its shape (the identity rule).
 * How to change safely: both materials include this file, so a change here moves
 * the card and the near head together - that is the point. Re-run the forb
 * golden before tuning a number: numbers belong in config, not here. */

attribute vec2 aXZ;
attribute vec4 aBase;
attribute vec4 aSize;
attribute vec2 aNrm;
attribute float aSeed;
attribute float aIdx;

uniform vec3 uStemWidth3; // per species: stem width, metres
uniform float uStemRingFrac;
uniform vec3 uStemLeanMin3; // per species: lean min, rad
uniform vec3 uStemLeanRng3; // per species: lean range, rad
uniform vec3 uStemCurve3;   // per species: extra tip bend, rad
uniform vec2 uSway;
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uTime;
uniform float uGust;
uniform vec3 uKeyDir;      // the shared U key: the head leans toward it
uniform float uHeadNodRad; // camera nod, rad (0 = view-independent card)
uniform vec3 uHeadTiltMin3; // least tilt of the head disc, per species, rad
uniform vec3 uHeadTiltMax3; // most tilt of the head disc, per species, rad
uniform float uHeadTiltSpreadRad; // random spread of the lean azimuth, rad
uniform float uHeadQuads; // TEMPLATE maximum of head cards per stem
// ?dandbg=1 probe: forces plausible sizes (see forb.vert.glsl).
uniform float uDbg;
uniform vec4 uPlantJit; // per-plant response: (amp, rate, dirRad, heightJit)

/** Pick a per-species uniform component from the packed species id
 * (floor(aSeed): 0 dandelion, 1 oxeye daisy, 2 yarrow). Species 3 (poppy, see docs/G13_HABITAT.md 7) has NO component: the last branch takes everything >= 1.5, so a poppy
 * wears the yarrow's leaf and stem form - deliberate, and the one exception
 * (nBunch) is overridden in forb.vert.glsl. */
float speciesPick(vec3 perSpecies, float sp) {
  vec3 m = sp < 0.5 ? vec3(1.0, 0.0, 0.0) : (sp < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
  return dot(perSpecies, m);
}

/** The plant's OWN hash key. aSeed packs (species, fract(seed)) and hashCell
 * FLOORS its input, so hash12(vec2(aSeed, ..)) handed every plant of a species
 * the same value - the field swayed, tilted and grew as one body. fract()
 * isolates the per-plant part; the species is still f.sp, so a per-species pick
 * is speciesPick(u..., f.sp) and never needs the raw seed. EVERY shader that
 * places a part must key with this, or the card and the near head land on
 * different stems. */
float plantKey() {
  return fract(aSeed) * 4096.0;
}

/** The stem a part belongs to. Leaves and stems carry their own index in aIdx;
 * a head card PACKS (stem, bunch) as stem*uHeadQuads + bunch (forbTemplate),
 * so the stem is the quotient - without this the head would hash a different
 * stem line than the strip draws and float off its own stalk. */
float stemIndex() {
  return aPart > 1.5 ? floor(aIdx / uHeadQuads) : aIdx;
}

struct Frame {
  vec3 up;
  vec3 east;
  vec3 f2;
  vec3 base;
  vec4 sz;
  float sp;
  vec3 bendDir;
  float sway;
};

struct Stem {
  vec3 base;
  vec3 across;
  vec3 dirS;
  vec3 tip;
  float h;
  float tipBend;
};

/** The plant's ground frame, the per-plant wind sample and the ?dandbg sizes. */
Frame makeFrame() {
  Frame f;
  f.up = normalize(vec3(aNrm.x, 1.0, aNrm.y));
  f.east = normalize(cross(f.up, vec3(0.0, 0.0, 1.0)));
  f.f2 = cross(f.east, f.up);
  f.base = vec3(aXZ.x, aBase.x, aXZ.y);
  // ?dandbg=1: force sizes that cannot hide (leaf 0.35 m, stem 1.2 m, head
  // 0.16 m) so a dead instance upload still paints, instead of collapsing
  // every plant to its base point.
  f.sz = mix(aSize, vec4(0.35, 1.2, 0.16, aSize.w), uDbg);
  // One wind sample per plant (not per part): the gust field at the plant's
  // own spot, the same windAt() the grass blades use (F1: one wind field).
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  float phase = hash12(vec2(plantKey(), stemIndex() + 0.5)) * 6.2831853;
  /* ONE wind, many responses: the field swayed, grew and tilted as one body.
   * windAt stays shared so the gust still TRAVELS across the field; what becomes
   * per-plant is the RESPONSE: amplitude, rate, and the direction the bend is
   * felt along (dirJit rotates the bend inside the horizontal plane). */
  float amp = 1.0 + (hash12(vec2(plantKey(), stemIndex() + 71.0)) - 0.5) * uPlantJit.x;
  float rate = uSway.y * (1.0 + (hash12(vec2(plantKey(), stemIndex() + 83.0)) - 0.5) * uPlantJit.y);
  f.sway = uSway.x * length(w) * amp * (0.7 + 0.5 * sin(uTime * rate + phase));
  float dirJit = (hash12(vec2(plantKey(), stemIndex() + 97.0)) - 0.5) * uPlantJit.z;
  vec2 wd = vec2(w.x * cos(dirJit) - w.y * sin(dirJit), w.x * sin(dirJit) + w.y * cos(dirJit));
  f.bendDir = normalize(vec3(wd.x, 0.0, wd.y) + f.up * 0.001);
  f.sp = floor(aSeed);
  return f;
}

/** The stem line, shared by the strip, the head card and the near head so the
 * head welds to the tip. `t` is the parameter the caller wants dirS at (the
 * strip passes its own aT, a head passes 1). */
Stem makeStem(Frame f, float t) {
  Stem s;
  // (docs 2.4): the stem LEANS per species and CURVES - the tilt grows
  // with t as ang(t) = (lean + curveK*t)*t, so the strip bends instead of
  // marching straight; curveK is signed per stem (no two stems arc alike).
  // dirS is used by BOTH the strip and the head-tip weld, so they cannot
  // drift apart.
  float si = stemIndex();
  // height jitter (uPlantJit.w): 1 +- w/2 of the species height, per plant
  s.h = f.sz.y * (1.0 + (hash12(vec2(plantKey(), si + 3.0)) - 0.5) * uPlantJit.w);
  float stemAng = aBase.y + hash12(vec2(plantKey(), si + 11.0)) * 6.2831853;
  vec3 stemFlat = normalize(cos(stemAng) * f.east + sin(stemAng) * f.f2 + f.up * 0.02);
  float lean = speciesPick(uStemLeanMin3, f.sp) +
    speciesPick(uStemLeanRng3, f.sp) * hash12(vec2(plantKey(), si + 17.0));
  float curveK = speciesPick(uStemCurve3, f.sp) *
    (hash12(vec2(plantKey(), si + 29.0)) * 2.0 - 1.0);
  s.base = f.base + stemFlat * (uStemRingFrac * f.sz.x * 0.5);
  s.across = normalize(cross(f.up, stemFlat));
  s.tipBend = f.sway * s.h * 0.5;
  s.dirS = normalize(f.up * cos((lean + curveK * t) * t) +
    stemFlat * sin((lean + curveK * t) * t));
  s.tip = s.base +
    normalize(f.up * cos(lean + curveK) + stemFlat * sin(lean + curveK)) * s.h +
    f.bendDir * s.tipBend;
  return s;
}

/* The disc's own plane: M1b (docs/G10_FLOWERS.md ref 09) - a lean azimuth drawn
 * from uHeadTiltSpreadRad around the sunward anchor (a full 6.28 = every
 * direction equally often) and a tilt drawn from (uHeadTiltMin3, uHeadTiltMax3),
 * so a head never turns as you walk and no two stems of a clump face the same
 * way. uHeadNodRad is the old 40-degree camera nod kept as a number; at 0 its
 * term vanishes. */
struct HeadFrame {
  vec3 faceN;
  vec3 tA;
  vec3 tB;
};

HeadFrame headFrame(Frame f, Stem s) {
  vec3 sunFlat = normalize(vec3(uKeyDir.x, 0.0, uKeyDir.z) + 1e-4);
  float az = atan(sunFlat.z, sunFlat.x)
    + (hash12(vec2(plantKey(), stemIndex() + 57.0)) - 0.5) * uHeadTiltSpreadRad;
  vec3 leanDir = vec3(cos(az), 0.0, sin(az));
  float tilt = mix(speciesPick(uHeadTiltMin3, f.sp), speciesPick(uHeadTiltMax3, f.sp),
    hash12(vec2(plantKey(), stemIndex() + 41.0)));
  vec3 toCam = cameraPosition - s.tip;
  vec3 toCamFlat = normalize(vec3(toCam.x, 0.0, toCam.z) + 1e-4);
  HeadFrame h;
  h.faceN = normalize(f.up * cos(tilt + uHeadNodRad)
    + leanDir * sin(tilt) + toCamFlat * sin(uHeadNodRad));
  h.tA = normalize(cross(h.faceN, abs(h.faceN.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  h.tB = cross(h.faceN, h.tA);
  return h;
}
