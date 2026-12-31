/* forbNearHead.ts - the real-geometry OXEYE DAISY head that replaces the painted
 * card head while the camera is close (docs/G12_FLOWERS.md 4).
 * Purpose: a card stops reading as a flower as soon as it is wide enough to
 *   study, so within NEAR_HEAD_V1.radiusM the head is drawn as geometry: a
 *   shallow hemisphere of disc florets ringed by ONE ring of curved ray
 *   florets that leave the dome rim level, run out nearly straight and only
 *   gently droop at the tip; neighbours shingle up and down over each other so
 *   the ring overlaps from root to about 80 % of its length. Every number below
 *   is a fraction of the plant's OWN head radius
 * Inputs: none - pure data. Consumed by render/veg/nearHeadGeometry.ts (the
 *   template) and shaders/forbHead.{vert,frag}.glsl (the shape and the paint).
 * Outputs: NEAR_HEAD_V1 and resolveNearHeadArms(query).
 * Invariants:
 *  - petalRootFrac < domeRadiusFrac, and the root radius is NOT scaled by
 *    upperScale: the ray ring starts inside the disc rim, below the dome's own
 *    surface there, so the crown closes the annulus between disc and rays (the
 *    unit test asserts it);
 *   - fadeFromM >= radiusM and fadeToM <= radiusM + 2: the cross-dissolve must
 *     start inside the instance window and finish well before it, or a head
 *     half-dissolves with no instances left to draw it;
 *   - the SHADE of a ray floret keeps R <= B: a warm grey crown reads pink
 *     beside a golden disc (the review note), and the disc's lit top
 *     and its shadow side are the two sampled golds below;
 *   - petalRootFrac + petalLengthFrac = 1: the ray tips land on the head's own
 *     radius, so the mesh silhouette matches the card's painted crown;
 * Units: metres, radians, fractions of the head radius.
 * How to change safely: this object is the only source - nearHeadMaterial.ts
 *   packs it into the head uniforms, nearHeadGeometry.ts + forbHead.vert.glsl
 *   build the shape from it, and nearHeadGeometry.test.ts asserts the shape
 *   they produce. A number change is a plate change: re-shoot the lab head
 *   (`?flowerLab=1&nh=1&labFov=7.5`) after moving one. The field list and its
 *   units live in forbNearHeadTypes.ts. */
import type { NearHeadConfig } from './forbNearHeadTypes';

export const NEAR_HEAD_V1: NearHeadConfig = {
  enabled: true,
  // the window MUST contain the fade band (the nearHeadSystem invariant, and
  // the reason radiusM is 5.6 and not 4.5): the card dissolves across
  // 4.5-5.6 m (nearHeadHandoff in forb.frag.glsl) and the mesh has to be drawn
  // underneath that whole band, or the bayer dissolve leaves holes with nothing
  // behind them.
  radiusM: 5.6,
  fadeFromM: 4.5,
  fadeToM: 5.6,
  /* 24 rays x 7 stations x 2 quads = 672 + dome 5 x 48 x 2 = 480 + rim bullets
   * 44 x 4 = 176 + collar 56 + calyx 16 = 1400 tris, so 260 heads = 364,000:
   * inside the 420k forb-tris gate. The head is only drawn inside the 5.6 m near
   * window, so the count is a fraction of the 6M triangle budget. */
  maxInstances: 260,
  // reference/daisy/: the disc measures 0.42 of the HEAD diameter in both
  // photos; 0.34 gave 0.53 and the head read as a gerbera
  /* 0.26, not 0.30: at 0.30 the dome's near-vertical rim flank stood OUTSIDE the
   * petal root circle (0.27) and caught the green ground bounce, which drew a
   * green polygonal ring around the cap in the lab head view. Inside the roots
   * the flank is hidden by the straps themselves. */
  domeRadiusFrac: 0.26,
  // the cap stands 0.55 of its OWN radius (docs/G12_REFERENCE_PASS.md): a raised
  // half ellipsoid. 0.55 x domeRadiusFrac 0.30 = 0.165 of the head radius.
  domeLiftFrac: 0.165,
  // the meridian (r/R)^p + (z/H)^2 = 1: p 3.2 made a plateau with a steep flank
  // (a cheese wheel, 11-07 review); 2.2 is one smooth dome, and the planner's
  // cap says no more than that.
  domeSuperP: 2.2,
  // 3 rings facet the side silhouette into a cap; 5 reads as a half dome
  domeRings: 5,
  // 40 columns: at 24 the cap's own silhouette was a visible octagon, at 48 the
  // head budget (1400 tris) was the cost the 11-07 review called heavy.
  domeSides: 40,
  // a closed cap of many small florets: 26 across gave beads with dark orange
  // gaps (a ladybird shell), 45 minified into cream at the plate size; the 11-07
  // review wants the florets LARGER and ROUGHER, and the reference counts about 24
  // across a head, so 24 - the beads read as individual tubes again.
  discFloretsAcross: 24,
  // ONE ring of 24: reference/daisy/daisy_pexels.jpg counts about 24 rays on
  // the near half of a head, and the user's read of g14 was one layer whose
  // petals cross their neighbours. The second ring (petalsUpper) is a config
  // choice that still works - emitPetalLayer loops zero times at 0 - but the
  // two-layer head read as a double aster.
  petalsLower: 24,
  petalsUpper: 0,
  // 5 stations resolve the arc, the droop and the roll; 3 is a bent plane. 7 cost
  // 28 tris a strap (672 for the crown) for a curve the plate cannot resolve.
  petalSegments: 6,
  /* 0.8 x domeRadiusFrac: the roots START under the dome, so the gap between two
   * straps cannot show sky at the root (the black star in the lab head view).
   * The photos show wide ray bases that crowd together and run under the disc. */
  petalRootFrac: 0.21,
  // root + length = 1 keeps the tips on the head's own radius (the card's
  // crown); 0.66 with the big disc gave short stubs
  petalLengthFrac: 0.79,
  // the bend lives in the OUTER half only (see the height profile), so a small
  // arc plus a small droop is what moves the tip; 0.05/0.05 closed the head
  // into a parasol (the g14 "clumped down" note).
  petalArcFrac: 0.03,
  petalDroopFrac: 0.02,
  /* the strap's full width (the curve that turns it into a leaf is
   * petalRootWidth/petalRootPinchT/petalWideT/petalTipTaper below, and the round
   * tip is cut in the fragment shader). 0.068 made slivers at 30 rays, 0.145
   * merged the crown into one paddled disc. */
  petalWidthFrac: 0.105,
  /* the base is a shade narrower than the strap and pinches over the first 6 %
   * of the length. Bases that come to a point are what left black teeth between
   * the rays; a root at FULL width welded two neighbours into one paddle at the
   * root circle, where the pitch is 2 pi r / petals. */
  petalRootWidth: 0.86,
  petalRootPinchT: 0.06,
  petalWideT: 0.7,
  // the leaf end: the mesh tapers to 0.9 of the widest width at t = 1 and the
  // fragment's elliptical cap rounds it from there; 0.62 with a deep round cut
  // turned the tips into spikes (11-07 plate).
  petalTipTaper: 0.9,
  // NO cut tips: every ray ends in the full soft round cap the fragment shader
  // already draws. The two fields stay so a partial cut can come back (share is
  // the fraction of rays cut, depth the bite as a fraction of the ray length).
  petalNotchShare: 0,
  petalNotchDepth: 0,
  petalAmbientNeutral: 1,
  /* The sun alone is warm enough to push a white strap to (213,202,191) on the
   * plate; at 0.6 the shade still measured R > B (176,173,169), and the target
   * wants a cool shade, so nearly all of the sun's tint comes out on rays. */
  petalKeyNeutral: 0.85,
  // the roots sit just BELOW the dome's rim plane so the dome covers them; 0.02
  // left them level with the rim and the gaps read through to the sky.
  lowerDropFrac: 0.04,
  // dormant at petalsUpper 0: a second ring lies ON the first (a small lift, not
  // a stand-up) and its straps reach near the lower tips.
  upperLiftFrac: 0.05,
  upperScale: 0.85,
  /* the tip-only stagger RANDOM PITCH FROM THE ROOT replaces: a tip lift cannot
   * make two straps intersect, so it stays 0 (kept as a config choice). */
  petalShingleFrac: 0,
  // each whole ray tilts about the tangent at its root inside this window: the
  // crossing the user asked for, and the ragged level fringe of the photos.
  petalPitchMinDeg: -12,
  petalPitchMaxDeg: 15,
  /* the midrib's V. The mesh only has three columns across a strap, so every
   * fold is a STRAIGHT crease and the light reads it as a hard grey line down
   * the middle (the 11-07 review's main fault). A sixth of the half-width still
   * reads as a folded strap; the shading band on top of it is petalFoldShade. */
  petalFoldFrac: 0.16,
  petalFoldMaxFrac: 0.34,
  petalFoldMoreShare: 0.2,
  // the edges wave along the length, per-ray phase; 0.03 faceted into saw teeth
  // at the mesh's station count (11-07 plate).
  petalWaveFrac: 0.015,
  petalYawJitterRad: 0.08,
  lengthJitter: 0.1,
  // signed and wide: the per-ray factor is 1 +/- this, so past 1.0 some rays
  // RISE instead of hanging - the photos are mostly level with a few up and a
  // few down, never a lampshade of identical droops. 1.4 with the small droop
  // threw rays upward past the disc; 0.9 keeps most near level.
  droopJitter: 0.9,
  // roll about each ray's own long axis, growing to the tip. At 0.25 the strap
  // rolls into a TUBE: the plate showed a bright edge and a shaded flank on every
  // ray, which is the "sausage" look the 11-07 review called plastic; a real ray
  // is a flat strap with a fold, so this stays a quarter-rad.
  petalRollJitterRad: 0.13,
  // curl must stay under petalDroopFrac: an un-jittered ray's tip sits at
  // -droop + curl, and the geometry test pins it BELOW its own root plane
  petalCurlFrac: 0.03,
  shadeJitter: 0.22,
  /* Warm white, R ABOVE B. The box sample of the lit rays in reference/daisy/
   * daisy_pixabay.jpg is sRGB (205,204,200) - R > B by 5 - and the plate measured
   * (211,214,216) with the old value, which was [0.98,1,0.99]: B was the LARGEST
   * component, so a crown of rays read blue-white no matter how the light was
   * tuned. This is the linear form of the photo sample; the value is the ALBEDO,
   * so it has to sit near 1 and let the light do the darkening - anything lower
   * clips the lit strap to grey. */
  petalLit: [0.965, 0.93, 0.915],
  // R <= B: a cool grey so the underside of a strap never goes pink. The same
  // photo sample read a neutral (165,165,161) for a shaded ray; the render
  // multiplies it by warm sky and sun, so the ALBEDO must stay cool.
  petalShade: [0.3, 0.33, 0.38],
  // the bullet's lit top sRGB (245,190,60) and the gap sRGB (150,100,20), the
  // two numbers the anatomy target names; their mean lands on the photo's
  // (212,154,39). The gaps are dark because the bullet is deep, not because a
  // ring was painted: an outline around every floret reads as a cartoon tray.
  bulletTop: [0.913, 0.515, 0.045],
  bulletGap: [0.305, 0.128, 0.007],
  /* the relief of one bullet: a cylinder's lit flank sits at 1.12 and the side
   * turned away at 0.32, the wall between two of them takes 0.45 ambient
   * occlusion, and the bead edge keeps only 0.6 px of anti-aliasing so the cell
   * boundary stays sharp (a soft edge reads as a painted scale). */
  bulletRelief: [0.32, 1.12, 0.45, 0.6],
  // the photo's own mean disc colour, sRGB (212,154,39) in linear light: what
  // the cap falls to when the floret grain is under 3 px (discColour).
  discFarMean: [0.6585, 0.3231, 0.0203],
  // the ring where the rays stand is occluded by the petals: the cap's albedo
  // falls to 65 % of itself there
  domeBaseDark: 0.65,
  // and that fall spans 30 % of the disc radius in from the rim, smooth
  domeBaseReach: 0.3,
  // the cap's sunless flank: 0.68 left the whole dome one flat gold ellipse
  discSunShade: 0.8,
  // a neighbour's cast shadow: cool sRGB (178,182,180) - cool enough to read as
  // shade, mild enough that a crown of them does not push the LIT ray mean from
  // warm white to blue white (measured on the plate, tools/lab_colour.py)
  neighbourShade: [0.4449, 0.4676, 0.4562],
  neighbourDark: 0.7,
  // greyer with a trace of green where the ray leaves the receptacle
  petalRootTint: [0.86, 0.9, 0.8],
  // the bump: a bullet's flank leans into the normal this hard
  bulletNormalK: 1.6,
  /* the bumpy edge: 44 bullets of 0.055 head-radii, close enough to OVERLAP into
   * one ring (36 of them left gaps and read as separate yellow spikes standing
   * outside the petals - the lab review's "rim bullets are rectangles"),
   * leaning up to 0.35 rad off the rim normal, sized/leaned by per-head hash. */
  bulletRimCount: 44,
  bulletRimSizeFrac: 0.055,
  bulletRimLeanRad: 0.35,
  // up and out, the way a real bullet stands on a cap's flank; the per-head
  // window then tips a few of them inward
  bulletRimBaseRad: 0.9,
  /* The dome's own REAL floret caps: a SEPARATE instanced mesh
   * (nearHeadCapsGeometry.ts + forbCaps.vert/frag.glsl) drawn only for the heads
   * inside domeBulletFadeM, so the head mesh keeps its own triangle count and
   * only a few heads pay for the caps. A cap is a CLOSED five-sided bump - 5
   * base verts sunk under the surface plus 1 tip, 5 tris - with hemisphere
   * normals, so light rolls over it; crossed quads read as confetti floating on
   * the dome, not as florets. */
  domeBulletCount: 240,
  /* a cap's radius at the pole, head radii. A golden-angle (phyllotaxis) field
   * of N caps on a disc of radius R repeats every R*sqrt(pi/N) - 0.033 with the
   * shipped numbers - so this diameter OVERLAPS its neighbours by about a third:
   * a real disc reads as one packed surface, and a cap that only touches leaves
   * the painted disc showing through between them. */
  domeBulletRadiusFrac: 0.0179,
  // its height over its OWN radius: a low bead. At 1.2 a five-sided bump reads
  // as a pyramid of spikes, which is the hedge the first plate showed; 0.7 was
  // still a cone, 0.5 is the height where the five facets start to merge.
  domeBulletHeightK: 0.5,
  // pole .. rim size ratio (the reference's rim bullets are ~1.4x the pole's)
  domeBulletGrowK: 1.4,
  // every cap inside 1.5 m, none past 2.2 m; each one arrives by hash, so a
  // head beads up cap by cap instead of all at once
  domeBulletNearM: 1.5,
  domeBulletFadeM: 2.2,
  // how far a cap's axis leans off the dome normal, radians (hashed in yaw)
  domeBulletLeanRad: 0.1,
  // how deep the base ring sinks, as a share of the cap's own radius
  domeBulletSinkFrac: 0.22,
  // instance capacity: how many heads may wear caps at once
  domeBulletMaxHeads: 24,
  /* 2-3 BROAD ridges across a strap: the shader varies the count, phase and
   * depth per strap, so this is the middle of the window. 8 even grooves read as
   * corduroy up close (the 11-07 review), 4 as corduroy too. */
  petalGrooves: 3,
  /* the elliptical cap at the ray's end, as a share of the length: the last
   * `frac` of the strap is a half-ellipse, so half-width/half-length = frac and
   * the end is broad and round (the photos: 0.105 wide over 0.73 long ~ 0.16).
   * The old parabola 1 - frac·lat² lifted the EDGES to 1 - frac of the length,
   * which at 0.4-0.6 is over 40 % of the strap and reads as a spike. */
  petalTipRoundFrac: 0.16,
  lowerDark: 0.52,
  outerDark: 0.86,
  edgeDark: 0.78,
  contactDark: 0.34,
  // a real head has a shaded side under its own cap; at 0.7 it greyed the whole
  // inner third of every ray, at 0.45 it is the root band only
  domeCastDark: 0.55,
  domeCastReach: 0.4,
  /* The ridges are a NORMAL effect. At 0.55 a head lit from near the camera
   * showed none of them and the ray read as flat white paper (11-07 review);
   * this is the share that survives a near-head-on sun. */
  ridgeMul: 1.1,
  /* the midrib is shading, not a line: a soft Gaussian band 0.6 of the
   * half-strap wide, at 6 % of the ray's white, whose strength the shader varies
   * strap to strap. At 0.3 with the card's narrow sigma it drew a hard grey-blue
   * streak down every ray (the 11-07 review's main fault). */
  petalFoldWidthFrac: 0.6,
  petalFoldShade: 0.06,
  /* how much of the ridge contrast is painted into the ALBEDO. The ridges are a
   * normal effect; the painted version read as dirt strokes on a wide strap. */
  petalRidgeAlb: 0.3,
  /** faint per-strap albedo noise, a share of the ray's white */
  petalGrain: 0.1,
  /* The collar is the plate the gaps between the ray straps see. Two rules, both
   * from the plates: it must REACH the dome's own rim, or the sky shows through
   * as a black star; and it must not be near-black, because the cone only ever
   * sees ambient - sRGB (70,80,45) under ambient rendered as a black hole between
   * every pair of roots. The reference shows green bracts there. The green RING
   * it once drew came from the DOME's steep flank catching the ground bounce, and
   * that flank sits inside the roots now. */
  collarSides: 28,
  collarInnerFrac: 0.12,
  // out to the dome's OWN rim (domeRadiusFrac) and no further: at 0.30 its flat
  // facets stuck out past the crown as a brown saw (11-07 review), and it still
  // fills the gap ring the ray roots leave, so no sky shows through
  collarOuterFrac: 0.24,
  collarZInFrac: -0.03,
  collarZOutFrac: -0.05,
  /* the ring the ray roots stand in: the plate showed BLACK stars between the
   * roots, because this cone only ever sees ambient, and sRGB (70,80,45) under
   * ambient is black. The reference shows green bracts there, so it carries the
   * stem's green. */
  collarOlive: [0.145, 0.21, 0.062], // sRGB (115,140,66)
  /* The cup's rim is the collar's OWN outer edge: the two plug the underside
   * together, and a rim wider than the collar (0.30 against a 0.26 collar) leaves
   * a lit lip of bracts under the crown - the geometry test pins it. The cup then
   * narrows to the stem top (the stem is ~0.09 of the head radius). */
  calyxBracts: 8,
  calyxTopFrac: 0.24,
  calyxStemFrac: 0.09,
  /* the rim sits in the band the geometry test pins (between the collar's inner
   * -0.03 and outer -0.05, so no daylight shows between the two from below);
   * what shrinks is the DROP to the stem - a third of it, so the bracts stop
   * reading as long teeth under the rays (planner 17:59) */
  calyxTopZFrac: -0.045,
  calyxStemZFrac: -0.1,
  calyxGreen: [0.118, 0.223, 0.037], // (96,130,54) stem green
  /* light THROUGH a ray floret when the sun is behind the head (the back-lit
   * term in forbHead.frag.glsl main). 0.22 left the glow under the ambient, so
   * a head against the sun read flat grey; 0.6 was a third over the ambient but
   * still invisible on a WHITE ray, because the glow only lifts what the albedo
   * already carries. 1.8 puts the ray's own luminance well over the front-lit
   * one, which is what the back-lit reference photos show. */
  petalTrans: 1.8
};

/** The two `?` arms of the near head. */
export interface NearHeadArms {
  /** `?nh=1` draws the near-head mesh at all. */
  readonly enabled: boolean;
  /** `?nhDbg=1` paints the mesh's shading normal, for the lab plate. */
  readonly dbg: boolean;
  /** ONE species' near mesh, on by default. `?nhd=0` daisy, `?nhn=0` dandelion,
   * `?nhy=0` yarrow. The point is an ATTRIBUTABLE card-vs-mesh A/B: with `?nh=0`
   * every species swaps at once, so a measured difference is mostly whatever else
   * is in frame (measured on the lab formation: 50,294 changed pixels, the bulk of
   * them daisies). One species off, one species measured. */
  readonly daisy: boolean;
  readonly dandelion: boolean;
  readonly yarrow: boolean;
  /** `?nhp=0` the poppy's near head off (docs/G13_HABITAT.md 7) */
  readonly poppy: boolean;
}

export function resolveNearHeadArms(q: URLSearchParams): NearHeadArms {
  const on = q.get('nh');
  const one = (k: string): boolean => q.get(k) !== '0';
  return {
    enabled: on === null ? NEAR_HEAD_V1.enabled : on !== '0',
    dbg: q.get('nhDbg') === '1',
    daisy: one('nhd'),
    dandelion: one('nhn'),
    yarrow: one('nhy'),
    poppy: one('nhp')
  };
}
