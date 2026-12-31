/* forbHeadYarrow.frag.glsl - paint the near yarrow cluster
 * (nearHeadYarrowGeometry.ts + forbHeadYarrow.vert.glsl). Round 2 is the COLOUR and
 * LIGHT pass against docs/G12_REFERENCE_PASS.md "Yarrow": the petal's median, its
 * light end and its shaded end, the cream centre with tan beads, the stalks that are
 * not lime, and the deep olive of the gaps.
 *
 * Purpose: turn each 2-triangle card into a floret with 4 to 6 fat overlapping petals
 *   and a large cream-tan centre, by a signed-distance cut - the brief's "painted
 *   floret cards, not petal geometry" - and light a crowded cluster so it reads as
 *   hundreds of separate florets instead of one white sheet.
 * Inputs (varyings): vWorld/vNormal/vViewZ (lib/vegFrag.glsl), vCard (the card's own
 *   -1..1 frame), vKeep (the dissolve weight), vShade (1 top layer, underShade under),
 *   vKind (0 floret, 1 pedicel, 2 under floret), vRnd (this floret's hash), vRadial
 *   (rim 0..1, distance from the cluster axis 0..1, height in head units).
 * Uniforms (all from config/forbNearHeadYarrow.ts via nearHeadYarrowMaterial.ts):
 *   uPetal / uPetalLight / uPetalShade  the petal's median (225,219,184), its light
 *     end (239,239,222) and its shaded end (127,129,85), LINEAR
 *   uCentre / uCentreLight / uCentreSeam  the cream button (226,210,169), the beads'
 *     lit tops (243,230,192) and the tan seams between beads (195,177,130)
 *   uDeep  the deep olive of the gaps and the cluster's interior (98,94,31)
 *   uStem  the stalks (90,104,39)
 *   uHead  (centreFrac, petalShade, petalCountMin, petalCountMax)
 *   uBeads (beadRings, angular cells), uAA (the petal edge's derivative floor)
 *   uPaint (rimDark, rimCool, coreShade, underDeep)
 *   uLight (beadSeam, shadeFloor, ambGain, keyGain)
 *   plus the shared U key/sky/ground the other head painters read.
 * Outputs: gl_FragColor in the renderer's output space, alpha = the petal coverage.
 * Invariants: the cut runs through ALPHA (alphaToCoverage on the material) with a
 *   floor on the AA band, so MSAA resolves the petal edge; the petal count and the
 *   bead phase are hashed on the FLORET (vRnd), never on the pixel, so they are
 *   stable under camera motion; the CENTRE is cream with tan seams - never orange,
 *   never brown (the brief calls out that mistake); the dark and light ends come from
 *   the RAMP between the two photo triples, not from a multiplier, so the median stays
 *   the median; the grade the dandelion wears is NOT applied here (yarrow's far card
 *   is not graded either).
 * How to change safely: the SDF is the brief's, in the same units (p in -1..1); every
 *   colour and gain lives in config/forbNearHeadYarrow.ts + docs/TUNING.md. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"

varying vec2 vCard;
varying float vShade;
varying float vKind;
varying float vRnd;
varying vec3 vRadial;

uniform vec3 uPetal;
uniform vec3 uPetalLight;
uniform vec3 uPetalShade;
uniform vec3 uCentre;
uniform vec3 uCentreLight;
uniform vec3 uCentreSeam;
uniform vec3 uDeep;
uniform vec3 uStem;
uniform vec4 uHead; // centreFrac, petalShade, petalMin, petalMax
uniform vec2 uBeads; // rings across the centre, angular cells
uniform vec2 uAA; // x: the floor on the petal edge's derivative, in SDF units
uniform vec2 uExtra; // (petal lift toward the light end, under layer solid 0/1)
uniform vec4 uPaint; // rimDark, rimCool, coreShade, underDeep
uniform vec4 uLight; // beadSeam, shadeFloor, ambGain, keyGain

/** the brief's floret: n fat rounded ovals around a large raised centre.
 * p is the card's own -1..1 frame; returns the petal's signed distance (<0 inside). */
float yarrowPetal(vec2 p, float n, float rot) {
  float a = atan(p.y, p.x) + rot;
  float seg = 6.2831853 / n;
  a = mod(a, seg) - 0.5 * seg;
  vec2 q = length(p) * vec2(cos(a), sin(a));
  return length((q - vec2(0.60, 0.0)) * vec2(1.0, 0.92)) - 0.40;
}

/** the cream button: uBeads.x bead rings across the centre, about 18 cells around it
 * (the brief counts 15-25 beads per floret), their tops catching the key and the
 * seams between them the photo's tan - never orange, never brown. */
vec3 centreColour(float rr, float inCentre) {
  float rings = fract(rr * (uBeads.x / max(uHead.x, 0.02)) - vRnd);
  float cells = fract(atan(vCard.y, vCard.x) * uBeads.y + 0.5 + vRnd);
  float bead = rings * cells;
  float seams = (1.0 - smoothstep(0.04, 0.14, bead)) * inCentre;
  float tops = smoothstep(0.50, 0.92, bead) * inCentre;
  // the button sits a shade under the petal so white stays separate on cream
  return mix(mix(uCentre * 0.9, uCentreLight, tops * 0.8), uCentreSeam, seams * uLight.x);
}

/** the petal's own photo range, then the deep olive of the interior, before any light */
vec3 floretAlbedo(vec2 p, float rr, vec3 n, float inCentre) {
  // half-lambert: a crowded cluster has no hard terminator to eat the petals
  float hl = dot(n, uKeyDir) * 0.5 + 0.5;
  float turn = clamp(hl * hl * 1.25, 0.0, 1.0);
  /* THE PETAL IS WHITE, not cream: the ramp runs from the photo's shaded end
   * (127,129,85) up to its light end (239,239,222) as the face turns to the key, and
   * the hold is the LIGHT end too (uPetalLight, 0.25 of the way). Round 2 held the
   * photo's MEDIAN (225,219,184) over the whole card and the head read as one beige
   * ball: that median is pulled down by the shaded undersides, it is not the colour
   * of a petal you can actually see. uPetal (the median) still paints the ring where
   * the petals meet the centre, below. */
  vec3 petal = mix(uPetalShade, uPetalLight, turn);
  // petalHold (uExtra.x): the lift toward the photo's light end, from the GAME plate
  petal = mix(petal, uPetalLight, uExtra.x);
  petal *= 1.0 - uHead.y * smoothstep(0.85, 0.30, rr); // darker toward the centre
  // the median lives in the shoulder where the petals meet the button (uHead.y)
  vec3 albedo = mix(petal, centreColour(rr, inCentre), inCentre);
  /* the deep olive: the under layer IS the shade of the gaps. It only belongs to a
   * card that FACES AWAY from the eye - the back of the mass seen through a gap.
   * Round 2 painted every low floret olive whatever way it pointed, so the far side
   * of each dome merged into one solid olive blob instead of showing florets. */
  float under = step(1.5, vKind);
  float back = 1.0 - clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
  float low = smoothstep(0.1, -0.2, vRadial.z) * back * back;
  /* NEITHER term may touch the bead centre (1.0 - inCentre on both). Round 3's plate
   * measured the dark dots at (100,107,27) - deepShadeCol is (98,94,31) - so they were
   * the UNDER layer seen through the top layer's gaps, painted over its own button: an
   * olive dot in the middle of every white floret. The gaps are the honest problem
   * (median nearest neighbour 1.12 floret widths); the dot was this line. */
  float interior = max(under * uPaint.w, low * uPaint.z) * (1.0 - inCentre);
  albedo = mix(albedo, uDeep, interior);
  return albedo * vShade;
}

void main() {
  dissolve(vKeep);
  vec3 n = normalize(vNormal);
  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * uLight.z;

  /* the stalks: one green strap, lit on the same terms as the cards so the cluster
   * and its stalks cannot drift apart in colour (round 1 used the head-local n.z on a
   * world-space normal, which did nothing). */
  if (vKind > 0.5 && vKind < 1.5) {
    float ds = mix(uLight.y, 1.0, abs(n.y));
    vec3 litS = uStem * (amb + key * ds * uLight.w);
    gl_FragColor = vec4(vegAtmosphere(litS, vWorld, vViewZ), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  vec2 p = vCard;
  float rr = length(p);
  float pn = floor(mix(uHead.z, uHead.w + 1.0, hash12(vec2(vRnd, 2.7))));
  /* The UNDER layer is carved as a SOLID disc (config underSolid), not as a petal: a
   * dome must block most of the view through it from any side (brief 2), and petal-
   * carved under cards still let the sky through the notches between their lobes - the
   * round-4 lab plate showed background through every lobe at NN 0.80 widths. */
  float sd = mix(
    yarrowPetal(p, pn, vRnd * 6.2831853),
    rr - 0.92,
    step(1.5, vKind) * uExtra.y
  );
  /* the AA band has a floor so a tiny card does not snap the iso-line onto pixel edges
   * (the dandelion's tip lesson), but the floor is a fraction of the CARD: at 0.02
   * (5 % of a 2-unit card) every foreshortened floret came through solid. config aaFloor. */
  float cov = smoothstep(0.0, -max(fwidth(sd), uAA.x), sd);
  if (cov <= 0.0) discard;

  float inCentre = 1.0 - smoothstep(0.0, -0.03, rr - uHead.x);
  float hl = dot(n, uKeyDir) * 0.5 + 0.5;
  float diffuse = mix(uLight.y, 1.0, hl * hl);
  vec3 lit = floretAlbedo(p, rr, n, inCentre) * (amb + key * diffuse * uLight.w);
  /* the rim florets of the photo are darker AND cooler than the middle of the mass */
  float rim = vRadial.x;
  lit *= mix(1.0, uPaint.x, rim);
  lit = mix(lit, lit * (vec3(1.0) + vec3(-0.08, 0.0, uPaint.y * 2.0)), rim * 0.6);

  gl_FragColor = vec4(vegAtmosphere(lit, vWorld, vViewZ), cov);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
