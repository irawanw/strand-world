/* forb.frag.glsl - shade the forb (dandelion, daisy or yarrow) with the
 * SAME terms grass.frag.glsl uses, so a flower and the sward under it cannot
 * disagree about the sun: half-lambert diffuse (Burley wrap - the quads are
 * flat cards and |N.L| goes black along the view axis), up-biased hemisphere
 * ambient with root AO, back-lit translucency on the leaves, the ground's own
 * wet sheen, and the identical aerial-perspective block (cloud-overridden sky,
 * altitude falloff, bank fog).
 * Inputs (varyings from forb.vert.glsl): vWorld/vNormal world, vUp 0 at the rosette root
 *   -> 1 at the head, vColour the per-plant albedo (dry-field wilted and jittered in the
 *   vertex), vViewZ fog depth, vKeep the sea gate (0 under the sea foot - the range fade is
 *   a vertex SHRINK now, so this is 0/1 and the bayer discard only removes the sea cut).
 * Uniforms (beyond the lib chunks' shared bundle): uRootShade/uTipShade albedo
 *   multipliers along vUp, uRootAo ambient occlusion at the rosette centre (the clump
 *   shades itself: the contact-darkness that sells "it grows HERE"), uTranslucency
 *   back-lit glow strength at the leaf tip; plus uKeyDir/uKeyColor/uSkyColor/uGroundColor/
 *   fog/sky/clouds/wet from U and, since CP1.9s, the horizon map pair + uSkyAo.
 * Outputs: linear HDR, fogged, tone-mapped and encoded by the renderer chunks
 *   - the same contract as every other world material.
 * Invariants:
 *   - the dissolve is a screen-door discard on the same 4x4 Bayer matrix the blades use,
 *     decided BEFORE lighting (opaque, depth-writing, unsorted - an alpha blend would
 *     need sorting and would brighten the fog behind);
 *   - NO specular: the wet term owns a leaf's sheen; a shiny pom is plastic (the moss rule).
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks `vegKeyLight`/`vegAtmosphere` (lib/vegLight.glsl, lib/atmosFog.glsl),
 *   the dither is lib/dither.glsl - a lighting change lands there, not here. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"
#include "lib/horizon.glsl" // CP1.9s: the sky-visibility map, for the ambient only

uniform float uRootShade;
uniform float uTipShade;
uniform float uRootAo;
uniform float uTranslucency;
/* The species-head uniforms live in a chunk (forb/headUniforms.glsl) because
 * the card and the real-geometry near head must not disagree about a colour. The
 * dandelion head therefore takes the SAME grade chunk (forb/headGrade.glsl) as the
 * near mesh, from the SAME config numbers, applied after tonemapping and gated to
 * vPart > 1.5 && vSpecies < 0.5 - the daisy, the yarrow, the leaves and the stems
 * are not graded and their pixels do not move. */
#include "forb/headUniforms.glsl"
/* round 7 hand-over: the SAME grade chunk the near-geometry head includes, so the
 * dandelion head cannot change colour at the switch. */
#include "forb/headGrade.glsl"
uniform float uCardBlueExtra; // round 9 item 3: far-card-only blue, added after the shared grade
/* The near-head hand-over (docs/G12_FLOWERS.md 4): (active, fadeFromM,
 * fadeToM). `active` is the system's armed flag times the AGL fade - 0 unless
 * the look arm is on, so the card is untouched by default. While the near-head
 * mesh is drawn it dissolves IN on the same bayer threshold this card gives up,
 * so a head is drawn exactly once at any distance. */
uniform vec3 uNearHead;
/* the same hand-over for the DANDELION's real pompom (forbHeadDandelion.*):
 * (active, fadeFromM, fadeToM) on this species' own band. */
uniform vec3 uNearDand;
uniform vec3 uNearYarrow;
uniform vec3 uNearPoppy;
/* the PLANT distance the vertex measured, so the head card and the near-head
 * mesh hand over on the same number (see uNearHead above). */
varying float vHeadDist;

varying float vUp;
varying vec3 vColour;
varying float vPart;
varying float vSpecies;
/* The POPPY far card (config/forbHeads.ts poppyCard + the near mesh's two albedos):
 * uPoppyCard = (dark dot radius, four-petal lobe depth, extra antialias band, spare),
 * uPoppyPetal / uPoppyDotCol = the SAME linear albedos forbHeadPoppy.frag paints. */
uniform vec4 uPoppyCard;
uniform vec3 uPoppyPetal;
uniform vec3 uPoppyDotCol;

varying float vSeed;
/* the head card's own in-plane axes (world), so the fragment can bend the
 * shading normal outward for the disc dome and the drooping petal tips.
 * Leaves/stems write a safe copy; only the head reads them. */
varying vec3 vTanA;
varying vec3 vTanB;
/* which bunch card of the stem this pixel is on (0 for a one-card head): the
 * per-bunch hashes salt on it, so no two bunches of a corymb wear the same
 * floret grid. */
varying float vBunch;

/* The species heads live one file each (one concept per file, and this file was
 * over the length cap with all of them inline): the daisy's ray/strap
 * machinery and the yarrow bunch. Both read the varyings and uniforms declared
 * above, and both write the shading normal the head card needs. */
#include "forb/daisy.glsl"
#include "forb/yarrow.glsl"
#include "forb/poppy.glsl"
#include "forb/plume.glsl"

vec3 headAlbedo(vec3 albedo, out vec3 headNrm) {

    headNrm = vNormal;
    float rot = vSeed * 6.2831853; // no two heads wear the pattern alike
    vec2 q = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * vUv;
    float r = length(q);
    float th = atan(q.y, q.x);
    if (vSpecies < 0.5) {
      /* DANDELION (ref 09 "a shallow parasol ... rays fan down from a raised
       * centre to a ragged fringe" + the fab_mountain_meadow_06 crop x1010-1125
       * y655-755): a crown of SEPARATE ray florets around a deep gold centre. ONE
       * hash per ray index drives tip AND brightness, so a long ray is a bright
       * ray - the coherence the photo has. rayGap is 1 on a ray line and 0 between
       * rays, and its 1-lines fall inside sector k = floor((th+pi)/step), so the
       * shape and the shade cannot drift apart. Past the solid centre each ray
       * keeps (1 - keep * t^thinPow) of its sector, ending at its own tip inside
       * the card. Below ~7 px per ray it closes to the same plain disc: no shimmer. */
      float aa = max(abs(dFdx(q.x)), abs(dFdy(q.y))); // pixel footprint, uv units
      float rayFade = 1.0 - clamp((aa - uDandRay3.x)
        / max(uDandRay3.y - uDandRay3.x, 1e-3), 0.0, 1.0);
      float nRay = max(uDandRay3.w, 1.0);
      float ix = floor((th + 3.1415927) * (nRay / 6.2831853)); // shape + shade
      float h = hash12(vec2(vSeed, ix));
      float fringe = rayGap(th, nRay, 0.13);
      float rim = uDandRay3.z + 0.05 * h; // ragged edge of the solid centre
      float tip = mix(uDandRay4.x, uDandRay4.y, hash12(vec2(vSeed, ix + 7.0)));
      if (r > tip) discard;
      float reach = clamp((r - rim) / max(tip - rim, 1e-3), 0.0, 1.0);
      if (r > rim && fringe < uDandRay4.w * pow(reach, uDandRay5.w) * rayFade) discard;
      // the seam between neighbouring rays, on the solid centre only
      float seam = (1.0 - smoothstep(uDandRay5.x, 1.0, fringe)) * (1.0 - reach) * rayFade;
      float bright = 1.0 + (h - 0.5) * 2.0 * uDandRay4.z * rayFade;
      float core = 1.0 - uDandRay5.z
        * (1.0 - smoothstep(uDandRay3.z * 0.3, uDandRay3.z, r));
      albedo = mix(uDandCore, uDandRay,
        smoothstep(uDandRay3.z * 0.7, uDandRay3.z * 1.3, r))
        * bright * (1.0 - seam * uDandRay5.y) * core;
    } else if (vSpecies < 1.5) {
      albedo = daisyHead(q, r, th, headNrm);
    } else if (vSpecies < 2.5) {
      /* YARROW (docs/G10_FLOWERS.md): a CORYMB. The vertex shader placed one
       * bunch card at each point of a golden-angle spiral, at its own height and
       * tilt; this paints the card the pixel is on. */
      albedo = yarrowBunch(q, r, th, headNrm);
    } else if (vSpecies < 3.5) {
      /* POPPY (docs/G13_HABITAT.md 7): the red disc with one dark dot. */
      albedo = poppyCard(q, r, th, rot, headNrm);
    } else {
      /* GRASS PLUME (R2 CP2.7): the crossed seed-head cards - forb/plume.glsl. */
      albedo = plumeHead(headNrm);
    }
  return albedo;
}

/** round 6 item 7: a stem's share of the ambient. The sky term on a vertical
 * strip is what made the side plate a pale mint stalk. */
uniform float uStemAmb;
/* The DANDELION's runcinate edge, carved inside the envelope (docs 2.4). Four
 * vec4s, all of them config/forbs.ts species dandelion.leafCarve*:
 *   A (where the end lobe starts, its fall-off power, its width at the base,
 *     lobes per side)
 *   B (sinus depth, the tip's rise, the lobe's size at the root / near the tip)
 *   C (teeth per leaf, tooth amplitude, the OTHER side's phase, the per-leaf jitter)
 *   D (side-vein darkening, the vein's slope, stipple share, spare)
 * vUv = (t along the leaf, signed side), so s = |side| is 0 at the midrib. */
uniform vec4 uDandCarveA;
uniform vec4 uDandCarveB;
uniform vec4 uDandCarveC;
uniform vec4 uDandCarveD;
/** E = (petiole length, petiole half-width, rib half-width at the base, rib taper).
 * F = (fold darkness of the shaded flank, per-leaf brightness spread, noise
 * frequency, noise amplitude). */
uniform vec4 uDandCarveE;
uniform vec4 uDandCarveF;

/* A SMOOTH 2-octave value noise for the dandelion's leaf surface: hash12 at the four
 * cell corners, blended by a smoothstepped fraction, so the stipple reads as a texture
 * instead of the blocky squares a raw hash12(t, s) left behind. */
float dandNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = smoothstep(0.0, 1.0, fract(p));
  float a = mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x);
  float b = mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x);
  return mix(a, b, f.y);
}

/* The dandelion's SILHOUETTE half-width at (t, s), in envelope units. THE SHEAR is
 * the whole shape: the lobe test reads tt = t + shear * s, so a point further out on
 * a flank (larger s) lands on a LOWER t. Every lobe tip then hooks BACK toward the
 * rosette and the arrowhead grows back barbs. Without it w() is one width per t and a
 * lobe can NEVER point back - that was the paper star. Below the petiole the blade is
 * a constant narrow stalk, which also kills the swirl of overlapping lobe bases at the
 * rosette centre. Numbers: config/forbs.ts leafCarveA/B/C/D/E. */
float dandLeafWidth(float t, float s, float side) {
  float tt = t + uDandCarveD.w * s;
  float end = max(uDandCarveA.x, 0.05);
  // one phase per leaf, and a different one per FLANK (side is signed): no two
  // halves match
  float ph = (side > 0.0 ? 0.0 : uDandCarveC.z) + hash12(vec2(vSeed, 3.0)) * uDandCarveC.w;
  float w;
  if (tt > end) {
    // the arrowhead: widest at its base, running down to the tip
    float e = (tt - end) / max(1.0 - end, 1e-3);
    w = (1.0 - pow(e, uDandCarveA.y)) * uDandCarveA.z;
  } else {
    float nl = max(uDandCarveA.w, 0.5);
    float f = fract(tt / end * nl + ph);
    /* a SHORT steep rise to the lobe's tip, then a LONG straight run down to the
     * next sinus. That asymmetry plus the shear is what points a lobe back. */
    w = uDandCarveB.x +
      mix(uDandCarveB.z, uDandCarveB.w, tt / end) *
      smoothstep(0.0, max(uDandCarveB.y, 0.01), f) * (1.0 - f);
  }
  w = mix(uDandCarveE.y, w, smoothstep(0.0, max(uDandCarveE.x, 0.01), t));
  // fine spiny teeth on every edge, both sides
  return w + uDandCarveC.y * abs(fract(tt * max(uDandCarveC.x, 1.0)) - 0.5);
}

/* The dandelion's SURFACE tone: one faint vein per lobe, a pale rib wide at the base
 * and narrowing to the tip (dan_leaf's rib is (161,152,89) against a (168,161,94)
 * blade, so a pale spine, not a bright line), the fold - the flank that turns away
 * from the key sits darker toward its edge, the TONE half of a lean the template
 * cannot carry as a normal - a smooth 2-octave stipple, and one brightness per leaf.
 * Called after the silhouette discard so nothing leaks past the edge. */
float dandLeafTone(float t, float s, float side, float w) {
  float tt = t + uDandCarveD.w * s;
  float ph = (side > 0.0 ? 0.0 : uDandCarveC.z) +
      hash12(vec2(vSeed, 3.0)) * uDandCarveC.w;
  float vn = abs(fract((tt - s * uDandCarveD.y) * max(uDandCarveA.w, 0.5) + ph) - 0.5);
  float rw = max(uDandCarveE.z * (1.0 - uDandCarveE.w * t), 1e-3);
  float tone = (1.0 - uDandCarveD.x * smoothstep(0.06, 0.0, vn)) *
    (1.0 + uDandCarveD.z * (1.0 - smoothstep(0.0, rw, s))) *
    mix(1.0, 0.62, smoothstep(0.55, 1.0, s / max(w, 1e-3)));
  tone *= 1.0 - uDandCarveF.x * (side > 0.0 ? 0.0 : s / max(w, 1e-3));
  /* (nz runs 0.25..1.0; 1.3333 = 1/0.75 centres it on zero, and the octave weights
   * 1 and 0.5 are structure, not tuning.) */
  float nq = max(uDandCarveF.z, 1.0);
  float nz = dandNoise(vec2(t * nq, s * nq * 0.5) + vSeed) +
      0.5 * dandNoise(vec2(t * nq * 2.0, s * nq) + vSeed);
  tone *= 1.0 + uDandCarveF.w * (nz - 0.75) * 1.3333;
  return tone * (1.0 + uDandCarveF.y * (hash12(vec2(vSeed, 11.0)) * 2.0 - 1.0));
}
/** round 6 job 3: the DANDELION's own leaf colour. A per-species colour would be
 * three vec3 uniforms and only one species differs from the shared `colour.leaf`,
 * so this carries the dandelion's triple and is read ONLY inside the branch gated
 * to species 0; the daisy and yarrow keep the colour the vertex handed (uLeafCol)
 * and their plates do not move. */
uniform vec3 uDandLeafCol;

vec3 leafAlbedo(vec3 albedo) {
    /* ---- LEAF: the species edge carved inside the smooth vertex envelope.
     * vUv = (t along the leaf, signed side), s = |side| is 0 at the midrib and 1 at
     * the envelope margin; past the species width w the pixel is DISCARDED (opaque
     * silhouette, the same contract as the head card). ---- */
    float t = vUv.x;
    float s = abs(vUv.y);
    float w;
    if (vSpecies < 0.5) {
      // round 6 job 3: this branch is gated to species 0, the dandelion
      albedo = uDandLeafCol;
      // DANDELION, from dan_leaf: the sheared runcinate edge, in dandLeafWidth
      w = dandLeafWidth(t, s, vUv.y);
    } else if (vSpecies < 1.5) {
      // DAISY: spoon - narrow petiole at the root widening to the bowl,
      // small crenate ripple on the flank. (docs hint zeroed the root; a
      // 0.25 floor keeps the leaf attached to the rosette.)
      w = 0.25 + 0.75 * smoothstep(0.0, 0.55, t) * (1.0 - 0.08 * abs(sin(t * 28.0)));
    } else {
      // YARROW: feathery - pinnate segments, deep lace cuts along the leaf.
      w = 0.25 + 0.75 * pow(abs(sin(t * 55.0)), 0.6);
    }
    if (s > w) discard;
    if (vSpecies < 0.5) {
      // the dandelion's own surface, AFTER the discard so it cannot leak past the edge
      albedo *= dandLeafTone(t, s, vUv.y, w);
    }
    if (vSpecies > 0.5) {
      // Midrib highlight + darker margin for the DAISY and YARROW (the dandelion
      // paints its own rib above): the third dimension the "paper" look was missing
      // on top of the vertex V-fold. 0.22 of the half-width is a visible spine.
      albedo *= (1.0 + 0.35 * (1.0 - smoothstep(0.0, 0.22, s))) *
        mix(1.0, 0.62, smoothstep(0.55, 1.0, s / max(w, 1e-3)));
    }
  return albedo;
}

/* NEAR-HEAD HAND-OVER (docs/G12_FLOWERS.md 4): within the mesh's window a DAISY
 * head is real geometry (forbHead.frag.glsl), and that draw keeps exactly the
 * pixels this one gives up - the same bayer4 threshold, the complementary test -
 * so the head is never drawn twice and never lost in the middle of the band.
 * uNearHead.x carries the mesh's own gates (armed, AGL fade), so a mesh the
 * system hid leaves this card solid. */
void nearHeadHandoff() {
  /* Single-exit for the GLSL->TSL generator: an early return would let the
   * generated WebGPU stage discard every pixel when the arm is OFF. */
  if (!(uNearHead.x <= 0.0 || vPart <= 1.5 || vSpecies < 0.5 || vSpecies > 1.5)) {
    float meshKeep = (1.0 - smoothstep(uNearHead.y, uNearHead.z, vHeadDist)) * uNearHead.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The DANDELION's hand-over: within its band the pompom is real geometry
 * (forbHeadDandelion.frag.glsl), which keeps exactly the pixels this card gives
 * up - the same bayer4 threshold, the complementary test, this species' window. */
void nearDandHandoff() {
  if (!(uNearDand.x <= 0.0 || vPart <= 1.5 || vSpecies >= 0.5)) {
    float meshKeep = (1.0 - smoothstep(uNearDand.y, uNearDand.z, vHeadDist)) * uNearDand.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The YARROW's hand-over, the same rule as the dandelion's and its own band
 * (NEAR_HEAD_YARROW_V1). Round 5: without it the card kept drawing its head
 * inside the near band, so a pale flat disc sat behind the real cluster - the
 * thing the near mesh was built to replace. */
void nearYarHandoff() {
  if (!(uNearYarrow.x <= 0.0 || vPart <= 1.5 || vSpecies < 1.5)) {
    float meshKeep = (1.0 - smoothstep(uNearYarrow.y, uNearYarrow.z, vHeadDist)) * uNearYarrow.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The POPPY's hand-over, the same rule again and its own band
 * (NEAR_HEAD_POPPY_V1). The forb field places no species 3 yet, so with nothing to
 * hand over uNearPoppy.x stays 0 and this returns on the first test. */
void nearPoppyHandoff() {
  if (!(uNearPoppy.x <= 0.0 || vPart <= 1.5 || vSpecies < 2.5)) {
    float meshKeep = (1.0 - smoothstep(uNearPoppy.y, uNearPoppy.z, vHeadDist)) * uNearPoppy.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The species hand-offs in ONE call: main() is at the 70-line cap and every species
 * with a near mesh since has needed its own line here. */
void nearSpeciesHandoffs() {
  /* THE PLUME (sp 4, R2 CP2.7) HAS NO NEAR MESH, and these gates are open-ended
   * (`vSpecies >= 2.5`): the poppy's band would dissolve the plume's cards. */
  if (!(vSpecies > 3.5)) {
    nearHeadHandoff();
    nearDandHandoff();
    nearYarHandoff();
    nearPoppyHandoff();
  }
}

void main() {
  // vKeep is the binary sea gate; dissolve() still works on a soft value.
  dissolve(vKeep);
  nearSpeciesHandoffs();

  vec3 albedo = vColour * mix(uRootShade, uTipShade, vUp);
  /* ---- HEAD CARD silhouette + pattern (BEFORE lighting): the pom is cut out of
   * the square card by discard, so the silhouette is the petal fringe and the
   * depth buffer stays honest (opaque, unsorted - the leaf dither's contract). */
  vec3 headNrm = vNormal;
  if (vPart > 1.5) {
    albedo = headAlbedo(albedo, headNrm);
    /* The parasol shows its UNDERSIDE from below the head: there you see the
     * shaded calyx and the bract tips, so it keeps a share of the colour and
     * goes a shade GREENER - never the grey-blue of a plain ambient fall. */
    if (!gl_FrontFacing && vSpecies < 0.5) albedo *= uDandParasol.y * vec3(0.9, 1.0, 0.66);
  } else if (vPart < 0.5) albedo = leafAlbedo(albedo);
  albedo = wetAlbedo(albedo, vNormal.y);

  // DoubleSide cards: shade the camera-facing side (the grass rule,).
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 base = vPart > 1.5 ? headNrm : vNormal;
  vec3 n = base * (dot(base, viewDir) < 0.0 ? -1.0 : 1.0);
  // Heads are flowers: no root AO (docs 2.5); leaves/stems keep the clump
  // contact-darkness.
  float ao = vPart > 1.5 ? 1.0 : mix(uRootAo, 1.0, vUp);

  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  // Half-lambert (Burley wrap): flat rosette cards go N.L ~ 0 whenever the key
  // runs along the view axis; the wrap keeps that reading out of black.
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  float diffuse = hl * hl;
  if (vPart > 1.5) {
    /* Petals are translucent: light enters one, scatters inside and leaves, so a
     * head turned away from the sun KEEPS its colour. Plain half-lambert does
     * not model that - it falls to the hemisphere ambient, which is sky blue,
     * and a daisy tipped 40 deg went slate (measured |R-B| 34 sRGB on the
     * tilted heads). The floor is what is left of the diffuse at N.L = 0. */
    diffuse = mix(uHeadDiffuseFloor, 1.0, diffuse);
  }
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) *
    clamp(ao, 0.0, 1.0) * horizonAmbient(vWorld.xz); // CP1.9s: ambient only, never the key
  if (vPart > 1.5) amb *= 1.2; // view-independent fill: a white head in shade stays white
  else if (vPart > 0.5) amb *= uStemAmb; // round 6 item 7: a scape is not lit by sky
  vec3 lit = albedo * (amb + key * diffuse);
  if (vPart > 1.5) {
    /* A flat card seen near edge-on is a line of petal edges, each in the shade
     * of its neighbour; ref 06's side view shows a thin DARK band there. Without
     * this the eye-level plate gets bright dashed streaks wherever a card plane
     * passes through the eye. */
    float edgeOn = 1.0 - abs(dot(normalize(base), viewDir));
    lit *= mix(1.0, uHeadEdgeShade, smoothstep(uHeadEdgeFrom, 1.0, edgeOn));
  }
  // Back-lit leaves: the sun through a rosette at low sun, tip-weighted. A STEM is
  // gated out (round 5): a scape is a solid stalk, it does not glow from behind;
  // the additive term on a weak diffuse washed our stem pale next to dan_low3.
  float back = pow(max(dot(viewDir, -uKeyDir), 0.0), 2.0);
  // leaves keep uTranslucency; the PLUME head adds its own grass.plume.transmit
  lit += key * albedo * (uTranslucency * vUp * (0.35 + 0.65 * back) * step(vPart, 0.5)
    + uPlumeB.y * back * step(3.5, vSpecies) * step(1.5, vPart));

  // Aerial perspective: the one shared expression (lib/atmosFog.glsl).
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  if (vPart > 1.5 && vSpecies < 0.5) { applyDandGrade(); gl_FragColor.b += uCardBlueExtra; } // round 7 hand-over
  #include <colorspace_fragment>
}
