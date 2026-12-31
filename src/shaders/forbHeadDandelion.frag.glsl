/* forbHeadDandelion.frag.glsl - paint the real-geometry dandelion pompom: strap
 * florets whose colour runs from deep gold at the pole through a middle gold to
 * the rim-tip yellow, standing in a gap of deep orange, EACH STRAP its own tone
 * with its own darkened long edges
 * (docs/G12_REFERENCE_PASS.md "Dandelion: round 2 after the rebuild", item 1; the
 * colours sampled as MEDIANS from bench/review/ref/dan_*).
 * Purpose: at arm's length the far card's painted parasol stops reading as a
 *   flower, because nothing about it changes with the view. Here every strap is
 *   a lit surface, so light falls ACROSS the head and the outline is ragged.
 * Inputs (varyings): vWorld/vNormal/vViewZ/vKeep/vUv (across -1..1, along 0..1)
 *   from lib/vegFrag.glsl, vU (the strap's place along the head, 0 pole .. 1
 *   rim), vKind (0 strap, 1 stigma thread, 2 body), vShade the per-floret
 *   brightness.
 * Uniforms:
 *   uCentreGold / uMidGold / uRimGold  the three ramp stops, painted on vU
 *   uThreadTip   what a stigma thread ends in: dark orange, not brown
 *   uGapOrange   the narrow gap between straps: deep orange, never black
 *   uPaint (rootShadeT, ridges, ridgeAlbedo, shadeFloor) how far up a strap the
 *     gap's shade reaches, how many fine ridges run along it, how much of that
 *     contrast the albedo carries, and the floor of the sun's diffuse
 *   uEdge (edgeDark, edgeFrom, hueShift, ambGain) item 1: how dark a strap's own
 *     long edges go toward the gap's orange, over which share of its width, how
 *     far the per-strap hash may pull its colour toward orange, and the gain on
 *     the sky/ground ambient
 *   uTip (teeth, toothDepth, cornerDepth) the tip's edge, as a share of the
 *     strap's length: tiny V nicks between the teeth and rounded corners
 *   uDbgHead     ?nhDbg=1: paint the normals instead
 * Outputs: linear HDR, fogged, tone-mapped and encoded - the contract every other
 *   world material keeps.
 * Invariants:
 *   - the dissolve runs FIRST and is the complement of the far card's (forb.frag
 *     .glsl): the same bayer threshold, the opposite test;
 *   - the colour runs on the strap's place on the HEAD (vU), never on a zone: a
 *     zone boundary is a ring of colour, which is the seam the 19:54 plates showed;
 *   - the gap colour is ORANGE: a black gap reads as holes cut in the head;
 *   - the overlap shade is a function of the strap's own geometry: its root sits
 *     in the gap's shadow AND its two long edges darken into that gap (item 1).
 *     The old invariant "never a painted line along a floret edge" is RETIRED:
 *     dan_rimtip shows thin darker lines at a strap's edges, and without them a
 *     row of identical neighbours reads as one flat slab of paper;
 *   - a strap's own tone is hashed per STRAP (vShade, vHue), never per pixel, so
 *     it is stable in time and identical on both sides of the head;
 *   - the tip is cut with COVERAGE, not discard, so the shipped MSAA resolves the
 *     nicks into a clean edge;
 *   - no specular: a shiny petal reads as plastic (the moss rule).
 * How to change safely: lighting is the shared vegKeyLight/vegAtmosphere pair; a
 *   new number goes to config/forbNearHeadDandelion.ts first. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"
/* round 7 hand-over: the grade now lives in forb/headGrade.glsl so the far card
 * runs the SAME function on the SAME numbers; this file no longer declares
 * uGrade or carries the maths itself. */
#include "forb/headGrade.glsl"

uniform vec3 uCentreGold;
uniform vec3 uMidGold;
uniform vec3 uRimGold;
uniform vec3 uGapOrange;
uniform vec3 uThreadTip;
uniform vec4 uPaint;
uniform vec4 uEdge;
/* round 3: (ridgeNormal, tipAaMinFrac, tipLift, bodyPaint) - the ridge share that
 * lives in the normal, the floor of the tip's AA band, how much lighter a strap's
 * tip is, and the body's share of centreGold. */
uniform vec4 uPaintB;
uniform vec3 uTip;
uniform float uTrans;
// round 3 item 7: where the dark orange anther starts along a thread
uniform float uThreadTipT;
/* round 5 "Bracts" (kind 3): dan_low3's cup is a dull mid green at the root and
 * about half of the curled-down outer bracts end brown. uBractC is
 * (innerWidth, outerWidth, bulge, brownFrom) - the vertex stage reads the widths. */
uniform vec3 uBractGreen;
uniform vec3 uBractBrown;
uniform vec4 uBractC;
/** the bracts whose per-floret hash is above this take the brown tip */
uniform float uBractBrownHalf;
/* round 6, corrected: the body is a plain FLOOR of deep gold under the knot. It is
 * painted flat and kept low, so from head and side all you see is the knot's own
 * upward petals - no collar, no contour lines, no visible dome. */
uniform vec3 uBodyGold;
/* round 6 item 2: (R,G) of the shade's tint at the dark end of the per-strap
 * spread, so a shaded strap goes deeper gold instead of grey-lemon. */
uniform vec2 uShadeTint;
/* round 5 item d: how much a DOWN-facing world normal mixes a strap toward
 * midGold (dan_low's lower straps are a rich gold, not pale lemon). */
uniform float uUnder;
uniform float uDbgHead;

varying float vU;
varying float vKind;
varying float vShade;
varying float vHue;
// the strap's own across direction, world: the ridge grooves lean the normal this way
varying vec3 vAcross;

/* The strap's OWN colour: the three-stop ramp on vU (never a zone), the per-strap
 * pull toward the gap's orange, the thread's anther over its last fifth and the
 * body's centreGold. */
vec3 strapColour(float t, float isStrap) {
  vec3 col = mix(uCentreGold, uMidGold, smoothstep(0.05, 0.45, vU));
  col = mix(col, uRimGold, smoothstep(0.45, 0.95, vU));
  col = mix(col, uGapOrange, uEdge.z * vHue * isStrap);
  col = mix(
      col,
      uThreadTip,
      smoothstep(uThreadTipT, 1.0, t) * step(0.5, vKind) * (1.0 - step(1.5, vKind)));
  /* round 5: the BRACTS (kind 3) are not gold at all. The hash picks which of the
   * outer ones carry the brown tip. */
  vec3 bract = mix(
      uBractGreen,
      uBractBrown,
      smoothstep(uBractC.w, 1.0, t) * step(1.0 - uBractBrownHalf, vHue));
  col = mix(col, bract, step(2.5, vKind));
  // the body's own paint: kind 2 ONLY - kind 3 is a bract, not a floor
  return mix(
      col,
      uBodyGold * uPaintB.w,
      step(1.5, vKind) * (1.0 - step(2.5, vKind)));
}

/* The strap's own surface: the gap's shade at its foot (a SQUARED ramp, round 3
 * item 4: a single smoothstep still switched visibly on the middle rows), the
 * lighter tip dan_centre shows, the ridge grooves (item 6: mostly in the normal,
 * which `ridge` comes back for) and the dark long edges that separate neighbours.
 */
vec3 strapSurface(vec3 col, float t, float side, float isStrap, out float ridge) {
  float shadeRamp = smoothstep(0.0, max(uPaint.x, 0.01), t);
  /* round 5 regression (a): the body's `t` runs from 0 DOWN to -1, so this ramp
   * pinned the whole cup to the gap's orange - the flat orange band at the waist.
   * The gap's shade belongs to a strap's foot, not to the body. */
  vec3 albedo = mix(col, mix(uGapOrange, col, shadeRamp * shadeRamp), isStrap);
  albedo = mix(albedo, albedo * uPaintB.z, smoothstep(0.55, 1.0, t) * isStrap);
  ridge = abs(sin(side * 3.1415927 * max(uPaint.y, 1.0)));
  albedo *= 1.0 - uPaint.z * (1.0 - ridge) * isStrap;
  albedo = mix(
      albedo,
      uGapOrange,
      uEdge.x * smoothstep(uEdge.y, 1.0, abs(side)) * isStrap);
  /* round 6 item 2: the per-strap shade drops G harder than R, so a strap lying in
   * its neighbour's shade goes DEEPER GOLD instead of grey-lemon (photo dark 10 %
   * 210,153,0 against a median of 235,179,1). */
  float dk = clamp(1.0 - vShade, 0.0, 1.0);
  vec3 tint = vec3(mix(1.0, uShadeTint.x, dk), mix(1.0, uShadeTint.y, dk), 1.0);
  return albedo * vShade * tint;
}

/* round 7: the GRADE moved to forb/headGrade.glsl (applyDandGrade) so the far card
 * runs the identical maths from the identical config numbers at the hand-over. */

void main() {
  // the hand-over with the far card: same bayer, complementary keep
  dissolve(vKeep);

  vec3 viewDir = normalize(cameraPosition - vWorld);
  // DoubleSide: a hanging tip shows its underside; shade the facing side
  vec3 n = vNormal * (dot(vNormal, viewDir) < 0.0 ? -1.0 : 1.0);
  if (uDbgHead > 0.5) {
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }
  float t = vUv.y;
  float side = vUv.x;
  float isStrap = 1.0 - step(0.5, vKind);

  /* the ramp the photos show: deep gold at the pole, a brighter gold in the
   * middle rows, the sampled yellow at the rim tips. It runs on vU, so there are
   * no rings of colour where one band of straps ends. */
  /* the ramp, the per-strap hue, the thread's anther, the body (strapColour) */
  vec3 col = strapColour(t, isStrap);
  /* the strap's own surface: the gap's shade at the foot, the lighter tip, the
   * ridge grooves and the dark long edges (strapSurface, round 3 items 4 and 6). */
  float ridge;
  vec3 albedo = strapSurface(col, t, side, isStrap, ridge);
  // the grooves lean the normal across the strap: soft shading, not a stripe
  n = normalize(n + vAcross * (uPaintB.x * (ridge - 0.5) * 2.0 * isStrap));
  /* round 5 item d: seen from BELOW a strap is a rich gold (dan_low about
   * 245,191,2): the light down there is the bounce off the head, which is gold. */
  albedo = mix(albedo, uMidGold, uUnder * max(-n.y, 0.0) * isStrap);

  /* the tip: TINY V nicks and rounded corners (dan_rimtip). The nick band falls
   * between the tooth centres, and the whole thing is 1.2 % of the strap's length
   * - a square rake of 7 % read as a comb. Coverage, not discard, so the shipped
   * MSAA resolves it into a clean edge; the descending smoothstep keeps the strap
   * and cuts only the last hair of it. */
  float edge = 1.0 -
      max(uTip.y, 0.0) * abs(fract(side * max(uTip.x, 1.0) * 0.5) * 2.0 - 1.0) -
      max(uTip.z, 0.0) * pow(abs(side), 4.0);
  /* round 3 item 3, the stair-steps: the AA band used to be fwidth(t) alone. On a
   * drooping, foreshortened tip that gradient drops below one MSAA sample, so the
   * iso-line snapped to pixel edges and alpha-to-coverage quantized it into steps.
   * The band now has a floor of tipAaMinFrac of the strap's own length, which
   * always covers a sample; the nick is 1.2 % of t, so nothing is blurred away. */
  float cov = smoothstep(edge, edge - max(fwidth(t), uPaintB.y), t);
  // a thread keeps its whole tip, and so does the body: neither is a strap
  cov = mix(cov, 1.0, 1.0 - isStrap);

  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  // a pompom turned away keeps its colour: the diffuse has a floor
  float diffuse = mix(uPaint.w, 1.0, hl * hl);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * uEdge.w;
  vec3 lit = albedo * (amb + key * diffuse);
  /* round 3 item 1: real petal TRANSLUCENCY - the sun through the strap, seen when
   * the strap is between the eye and the sun. A dandelion glows; a diffuse-only
   * pompom is matte paper. */
  lit += albedo * key * uTrans * max(dot(-n, uKeyDir), 0.0);
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, cov);
  #include <tonemapping_fragment>
  applyDandGrade(); // round 3 item 1 + round 4 item 3; shared with the far card
  #include <colorspace_fragment>
}
