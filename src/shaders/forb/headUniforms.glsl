/* forb/headUniforms.glsl - the species-head uniform block: the colours and the
 * pattern numbers of the dandelion crown, the oxeye daisy disc/rays and the
 * yarrow corymb, plus the head-only lighting terms.
 * Why a chunk: TWO materials paint a forb head - the card (forb.frag.glsl) and
 * the real-geometry near head (forbHead.frag.glsl) - and a hand-over between
 * them must not change a colour. Every number here is a FORBS_V1.head.* /
 * FORBS_V1.colour entry packed by render/veg/forbUniforms.ts.
 * Inputs: none (declarations only). Outputs: the uniforms the head painters in
 *   forb/daisy.glsl, forb/yarrow.glsl and forbHead.frag.glsl read.
 * Invariants: the packing comments (which component is what) are the contract
 *   with forbUniforms.ts; a new number goes to config first, then here.
 * How to change safely: both includers see the change at once - that is the
 *   point. resolveGlsl does not recurse, so each consumer includes it itself. */

/* head colours (FORBS_V1.colour): lemon ray + deeper core. */
uniform vec3 uDandRay;
uniform vec3 uDandCore;
/* DANDELION parasol: .y is the share of its colour the UNDERSIDE keeps. */
uniform vec2 uDandParasol;
/* DANDELION ray crown (FORBS_V1.head.dandelion, packed by forbUniforms.ts):
 *   uDandRay3 (fadeFromAa, fadeToAa, solid centre radius, rays per head)
 *   uDandRay4 (near tip, far tip, per-ray brightness spread, angular keep)
 *   uDandRay5 (seam half-width, seam depth, core depth, ray width curve)
 * Radii are card uv: the card spans -1..1, so a head N px wide has aa ~ 2/N. */
uniform vec4 uDandRay3;
uniform vec4 uDandRay4;
uniform vec4 uDandRay5;
uniform vec3 uDaisyPetal;
uniform vec3 uDaisyDisc;
uniform vec4 uDaisyH; uniform vec2 uDaisyI; uniform vec3 uDaisyRing;
uniform vec3 uYarrow;
/* ---- DAISY head pattern (docs/G10_FLOWERS.md). Every number is
 * FORBS_V1.head.daisy (src/config/forbHeads.ts), packed by forbUniforms.ts:
 *   uDaisyA (petalCount, backRingOffsetSteps, innerR, halfWidth)
 *   uDaisyB (strapFrac, tipMin, tipVar, angleJitterRad)
 *   uDaisyC (widthJitter, backShade, backShadowWidth, creaseDark)
 *   uDaisyD (creaseWidth, tipBend, fadeHalfWidths, discShare)
 *   uDaisyE (floretPitch, floretGoldenAngleRad, floretJitter, floretEdgeDark)
 *   uDaisyF (discDome, junctionWidth, junctionDark, discRimStart)
 *   uDaisyG (backLengthMul, petalShadeVar, floretFadePitches, floretMeanDark).
 *   uDaisyMeanMix far mean mix; uDaisyDiscRim the orange rim of the eye;
 *   uDaisyH (domeLight, ringMix, ringFrom, ringTo); uDaisyI (rootDark, rootFall).
 * Spaces: the card's own uv (vUv, rotated by the plant spin) - r is a
 * fraction of the card radius, th the azimuth in radians. ---- */
uniform vec4 uDaisyA;
uniform vec4 uDaisyB;
uniform vec4 uDaisyC;
uniform vec4 uDaisyD;
uniform vec4 uDaisyE;
uniform vec4 uDaisyF;
uniform vec4 uDaisyG;
uniform float uDaisyMeanMix;
uniform vec3 uDaisyDiscRim;
/* (ridgeAmp, ridgeCount, tipNotch, discSunShade): fine lengthwise ridges on the
 * petals, the share of petals whose tip is notched rather than blunt, and how
 * far the side of the disc that turns from the sun falls into shade. */
uniform vec4 uDaisyJ;
/** albedo of the grey-blue shade on a petal: ridges, the collar beside the disc
 * and petals that turn away. Pure white survives only on the crests. */
uniform vec3 uDaisyPetalShade;
/* CARD-ONLY (cool, root, shadeVar multipliers, spare): applied inside forb/daisy.glsl,
 * which the far card includes alone. The near mesh declares it and never reads it. */
uniform vec4 uDaisyCard;
/* ---- YARROW bunch pattern (docs/G10_FLOWERS.md). Every number is
 * FORBS_V1.head.yarrow (src/config/forbHeads.ts), packed by forbUniforms.ts:
 *   uYarrowA (domeSoftFrom, gapDark, rimDark, edgeJitter)
 *   uYarrowB (upBias, toneJit, centreWarm, unused)
 *   uYarrowC (bunchDome, -, -, -)
 * uYarrow is the white of the ray florets, uYarrowGold the eye of each. ---- */
uniform vec3 uYarrowGold;
uniform vec4 uYarrowA;
uniform vec4 uYarrowB;
uniform vec4 uYarrowC;
/* head lighting: the translucent-petal
 * diffuse floor, and the shade that keeps an edge-on card from drawing a
 * bright dashed streak. Both apply to the HEAD only (vPart > 1.5). */
uniform float uHeadDiffuseFloor;
uniform float uHeadEdgeShade;
uniform float uHeadEdgeFrom;
