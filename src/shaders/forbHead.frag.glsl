/* forbHead.frag.glsl - paint the real-geometry daisy head: a cap of disc
 * florets ringed by two layers of ray florets (docs/G12_FLOWERS.md 4).
 * Purpose: at arm's length the card's painted disc stops reading as a flower,
 *   because nothing about it changes with the view. Here the disc is a beaded
 *   cap whose florets catch the sun differently as the head turns, and each ray
 *   floret is a lit strap with real normals, so light falls ACROSS it.
 * Inputs (varyings from forbHead.vert.glsl): vWorld/vNormal world, vUv (disc:
 *   position in DISC-RADIUS units, -1..1; petal: (across -1..1, along 0..1)),
 *   vLayer (0 disc, 1 lower rays, 2 upper rays, 3 collar, 4 calyx, 5 rim
 *   bullets), vShade the per-petal/per-bract brightness, vNotch the tip cut,
 *   vAcross (for a ray the strap's lateral direction, which carries the fold and
 *   the edge bumps; for a bullet vAcross is its AXIS), vRadial the ray's /
 *   bullet's own outward direction (the cap's cast shade), vCast (side, width) of
 *   the band where the next ray lies over this one, vArcK the disc's meridian arc
 *   length over its plan radius at this ring - the floret lattice is painted in
 *   arc length, so bullets stay round where the flank is steep -, vViewZ fog
 *   depth, vKeep the dissolve weight.
 * Uniforms: the shared head block (forb/headUniforms.glsl - the card's PATTERN
 *   numbers, which the mesh borrows for the groove fade and the per-floret
 *   grain) plus the mesh's own palette, sampled from reference/daisy/:
 *   uNearPetal / uNearPetalShade white and cool grey (R <= B) for the rays,
 *   uPetalAmbNeutral / uPetalKeyNeutral how far the sky term and the sun are
 *     pulled to their own luminance on a ray, which is what keeps white white
 *   uPetalFoldShade (strength, width) the midrib's SOFT shading band, uPetalRidgeAlb
 *     how much of the ridge contrast the ALBEDO carries (the rest lives in the
 *     normal), uPetalGrain a faint per-strap albedo noise
 *   uNearDisc / uNearDiscShade golden yellow and deep gold for the cap,
 *   uNearDiscShadeAmt how far the sunless flank falls to the deep gold,
 *   uBulletRelief (flank from the sun, flank to the sun, seam AO, bead AA tail)
 *   uDomeBase (dark, reach) the cap's occluded base ring: the albedo share at the
 *     rim and how far it spans inward, as a share of the disc radius
 *   uDome (radiusFrac, liftFrac, floretsAcross, columns[geometry only])
 *   uPetalA (petalsLower, petalsUpper, rootFrac, lengthFrac) - .y is the upper
 *     layer's count, which is what locates the overlap band
 *   uPetalD (roll, curl, grooves, tipRound) - .z/.w are the grooves and the
 *     round tip cut below; .x/.y shaped the strap in the vertex shader
 *   uNearShade (lowerDark, outerDark, edgeDark, contactDark)
 *   uNearNeighbour / uNearNeighbourAmt the cool grey a neighbour's cast shadow
 *     takes on a ray, and at what share of its own brightness
 *   uNearRootTint the grey-green where a ray leaves the receptacle
 *   uDomeCast (dark, reachFrac) the cap's own cast shade on the rays nearest it,
 *     and how far up the strap it reaches at a low sun
 *   uBulletNormalK how hard a bullet's flat flank leans back to its own axis
 *   uRidgeMul  strength of the petal grooves relative to the card's
 * Outputs: linear HDR, fogged, tone-mapped and encoded - the same contract as
 *   every other world material.
 * Invariants:
 *   - the dissolve runs FIRST and is the exact complement of the card head's
 *     (forb.frag.glsl): the same bayer4 threshold, the opposite test, so the two
 *     draws never overlap and never leave a hole;
 *   - the mesh wears its OWN sampled palette (config/forbNearHead.ts): the card
 *     paints a flat crown at distance and cannot carry a cool grey at arm's
 *     length without going pink, so the two differ by design - the hand-over
 *     band is 4.5-5.6 m, where no viewer compares swatches;
 *   - the disc's florets are a PHYLLOTAXIS pattern (golden angle), each with its
 *     own BUMP normal and only a slight albedo change: a square lattice reads as
 *     a woven cloth and a dark ring around every bead reads as a cartoon tray;
 *   - the ray florets' furrows are bent into the NORMAL first and only then
 *     painted, so a raking sun is what makes them read;
 *   - no specular: a shiny petal reads as plastic (the moss rule).
 * How to change safely: lighting is the shared vegKeyLight/vegAtmosphere pair;
 *   a new number goes to config/forbNearHead.ts first. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"
#include "forb/headUniforms.glsl"

uniform vec4 uDome;
uniform vec4 uPetalD;
uniform float uPetalAmbNeutral;
uniform float uPetalKeyNeutral; // how far the sun is pulled to neutral on a ray
uniform vec2 uPetalFoldShade; // (strength, width) of the midrib's soft shading band
uniform float uPetalRidgeAlb; // share of the ridge contrast carried in the albedo
uniform float uPetalGrain; // faint per-strap albedo noise, a share of the white
uniform vec4 uBulletRelief; // (side from the sun, side to the sun, seam AO, bead AA tail)
uniform vec2 uDomeBase; // (dark, reach): the cap's occluded base ring, rim inward
uniform vec4 uNearShade;
uniform vec3 uNearPetal;
uniform vec3 uNearPetalShade;
uniform vec3 uNearDisc;
uniform vec3 uNearDiscShade;
/* the reference photo's own mean disc colour (linear light), reached when the
 * floret grain fades out - see discColour */
uniform vec3 uNearDiscMean;
uniform float uNearDiscShadeAmt;
uniform float uRidgeMul;
uniform vec4 uPetalA;
uniform vec3 uNearCollar;
uniform vec3 uNearCalyx;
uniform vec3 uNearNeighbour;
uniform float uNearNeighbourAmt;
uniform vec3 uNearRootTint;
uniform vec2 uDomeCast;
uniform float uBulletNormalK;
uniform float uNearTrans;
uniform float uCalyxBracts;
uniform float uDbgHead;

/* vWorld/vNormal/vViewZ/vKeep/vUv come from lib/vegFrag.glsl (the same
 * contract forb.frag.glsl reads); only the near-head terms are declared here. */
varying float vLayer;
varying float vShade;
varying float vNotch;
/* The ray's / bullet's own outward direction, and the neighbour's overlap band
 * (side, width) - both from forbHead.vert.glsl. */
varying vec3 vRadial;
varying vec2 vCast;
/* the disc's arc-length / plan-radius ratio at this point (forbHead.vert.glsl):
 * the floret lattice is painted with it, so bullets stay ROUND on the steep
 * flank instead of stretching into fish scales toward the rim. */
varying float vArcK;
varying float vAzim;
varying vec3 vFaceN;
varying vec3 vAcross;

#include "forb/headDiscPaint.glsl"
#include "forb/headRayShade.glsl"

/** One ray floret: near-white with its furrows bent into the NORMAL (uPetalD.z
 * parallel ones, root to tip) and a faint albedo trace of the same;
 * the round tip the vertex grid cannot carry; and the darkening - outer end,
 * edges, the root against the disc, the lower ring under the upper one when a
 * second ring exists, the cap's own cast shade on the sunless side, and a soft
 * band where the next ray (which has its OWN pitch) lies over this one. All
 * darkening, no specular. */
vec3 petalColour(vec3 n, out vec3 nOut, out float cov) {
  float lat = vUv.x;
  float t = vUv.y;
  /* The round end is an ELLIPTICAL CAP, not a parabola: the tip circle of radius
   * cap (uPetalD.w, a share of the length) centred at t = 1 - cap, so the last
   * `cap` of the strap is a half-ellipse - a broad round end (the photos), where
   * 1 - cap·lat² lifted the edges to 40 % of the length and made a spike.
   * The cut is ALPHA TO COVERAGE, not discard: a discarded tip stair-steps at
   * the shipped MSAA sample positions, which read as saw teeth on the silhouette.
   * Only a near-empty fragment is discarded, so the depth write stays cheap. */
  float cap = max(uPetalD.w, 1e-3);
  float tipAt = 1.0 - cap * (1.0 - sqrt(max(1.0 - lat * lat, 0.0)))
    - vNotch * (1.0 - min(abs(lat), 1.0));
  cov = smoothstep(tipAt, tipAt - max(fwidth(t), 1e-5), t);
  if (cov < 0.02) discard;
  float aa = fwidth(lat);
  /* 2-3 BROAD ridges, with the count, phase and depth different on every strap
   * (the strap's own hash), and gone before the tip, where a real ray is a thin
   * membrane. Eight even grooves read as corduroy (the 11-07 review). */
  float pHash = hash12(vec2(vAzim * 91.7, 11.0));
  float G = max(uPetalD.z, 1.0) * (0.75 + 0.5 * pHash);
  float ph = 6.2831853 * abs(lat) * G + pHash * 2.4;
  float crest = 0.5 + 0.5 * cos(ph); // 1 on a ridge, 0 in a furrow
  float fade = (1.0 - clamp(aa / max((2.0 / G) * uDaisyG.z, 1e-4), 0.0, 1.0))
    * (1.0 - smoothstep(0.62, 0.9, t));
  /* The ridges live in the NORMAL: each furrow leans the shading normal toward
   * the nearer ridge (slope -sin(ph) along the strap's own across direction); the
   * albedo takes only a faint version (uPetalRidgeAlb), because painted dark
   * lines read as dirt strokes once the strap is wide enough to see. */
  nOut = normalize(n + normalize(vAcross) * (-sin(ph) * sign(lat)) * uRidgeMul * 0.5 * fade);
  vec3 col = uNearPetal * vShade;
  col = mix(col, uNearPetalShade * vShade, (1.0 - crest) * uDaisyJ.x * uPetalRidgeAlb * fade);
  col *= 1.0 - 0.16 * uPetalRidgeAlb * smoothstep(0.3, 0.02, crest) * fade;
  col *= 1.0 + crest * uDaisyJ.x * 0.3 * uPetalRidgeAlb * fade;
  // the only texture on a ray: faint per-strap grain, well under a tenth
  col *= 1.0 + (hash12(vUv * 37.0 + vAzim * 13.0) - 0.5) * uPetalGrain;
  rayDarken(col, lat, t);
  return col;
}

/** A rim bullet (aLayer 5): a short gold cylinder on the dome's flank, its own
 * brightness, the tip a shade lighter and the base falling into the cap's deep
 * gold where it meets it. The crossed quads are flat, so the flank leans back
 * toward the bullet's own axis (vAcross) by uBulletNormalK, hardest near the
 * tip, which is what stops the ring reading as a crown of little boxes. */
vec3 bulletColour(vec3 n, out vec3 nOut) {
  vec3 axis = normalize(vAcross);
  nOut = normalize(n + axis * (uBulletNormalK * 0.35 * vUv.y));
  float key = max(dot(nOut, uKeyDir), 0.0);
  vec3 col = mix(uNearDiscShade, uNearDisc, 0.35 + 0.5 * vUv.y);
  return col * vShade * (0.55 + 0.65 * key);
}

/** The collar (aLayer 3): dark olive, in the head's own shade, a little darker
 * toward the centre where the stem enters. It exists to stop the ground showing
 * through the head, so it carries no pattern. */
vec3 collarColour(vec3 n) {
  float key = max(dot(n, uKeyDir), 0.0);
  return uNearCollar * (0.55 + 0.6 * key) * mix(0.7, 1.0, vUv.y);
}

/** The calyx (aLayer 4): green bracts, a rib down each one, darkening as the
 * cup narrows into the stem, each bract its own brightness (vShade). */
vec3 calyxColour() {
  float rib = 0.5 + 0.5 * cos(6.2831853 * fract(vAzim * uCalyxBracts));
  return uNearCalyx * vShade * (0.8 + 0.35 * rib) * mix(1.0, 0.55, vUv.y);
}

void main() {
  // The hand-over with the card head: same bayer, complementary keep.
  dissolve(vKeep);

  vec3 viewDir = normalize(cameraPosition - vWorld);
  // DoubleSide: a drooping tip shows its underside; shade the facing side.
  vec3 n = vNormal * (dot(vNormal, viewDir) < 0.0 ? -1.0 : 1.0);
  vec3 nOut = n;
  float cov = 1.0;
  vec3 albedo;
  if (vLayer < 0.5) albedo = discColour(n, nOut);
  else if (vLayer < 2.5) albedo = petalColour(n, nOut, cov);
  else if (vLayer < 3.5) albedo = collarColour(n);
  else if (vLayer < 4.5) albedo = calyxColour();
  else albedo = bulletColour(n, nOut);
  n = nOut;

  if (uDbgHead > 0.5) {
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }

  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  // translucent petals and disc: a head turned away keeps its colour (the card's
  // floor, or a tipped head goes slate).
  float diffuse = mix(uHeadDiffuseFloor, 1.0, hl * hl);
  /* A thin ray floret with the sun BEHIND it glows warm - the back-lit term the
   * card can only fake with its diffuse floor. Rays only: the disc is solid. */
  float back = pow(max(dot(-viewDir, uKeyDir), 0.0), 3.0) * uNearTrans
    * step(0.5, vLayer) * step(vLayer, 2.5);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * 1.2;
  /* Rays only: with the sun off them this sky/ground term is all they have, and
   * in the hill's shadow it read blue-violet (the 11-07 field plate). Pull it to
   * its own luminance so a shaded petal stays grey-white. */
  float isRay = step(0.5, vLayer) * step(vLayer, 2.5);
  amb = mix(amb, vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), uPetalAmbNeutral * isRay);
  /* The sun is warm; a white ray floret is not. The key light goes to its own
   * luminance on rays before it multiplies them, so a lit strap lands on the
   * sampled white instead of beige, and the back-lit glow keeps its warmth. */
  vec3 keyRay = mix(key, vec3(dot(key, vec3(0.2126, 0.7152, 0.0722))), uPetalKeyNeutral * isRay);
  /* the glow is warmer than the sun itself: a ray is thin at the tip and what
   * comes through is the yellow end of the spectrum */
  vec3 lit = albedo * (amb + keyRay * diffuse)
    + albedo * key * back * vec3(1.0, 0.88, 0.62);
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, cov);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
