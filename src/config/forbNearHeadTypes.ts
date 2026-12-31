/* forbNearHeadTypes.ts - the field list and units of the near daisy head.
 * Purpose: keep the DATA (forbNearHead.ts) and its SHAPE apart, the same way
 *   splatTypes.ts sits beside splat.ts, so the config object stays under the
 *   file-length rule while every field keeps its doc where it is edited.
 * Inputs: none - pure types.
 * Outputs: NearHeadConfig, the type NEAR_HEAD_V1 and the head uniforms follow.
 * Invariants: the units and the cross-field invariants are stated on the fields
 *   below and asserted by render/veg/nearHeadGeometry.test.ts.
 * How to change safely: add a field here, give it a value in forbNearHead.ts and
 *   pack it in nearHeadMaterial.ts; a number change is a plate change, so
 *   re-shoot the lab head (`?flowerLab=1&nh=1&labFov=7.5`). */

export interface NearHeadConfig {
  /** default ON since 11-07 (user: ship it); `?nh=0` is the off arm. */
  readonly enabled: boolean;
  /** instance window: heads closer than this are drawn as meshes. */
  readonly radiusM: number;
  /** the card head hands over to the mesh across (fadeFromM, fadeToM). */
  readonly fadeFromM: number;
  readonly fadeToM: number;
  /** tris gate: heads x trisPerHead stays inside the forb tris budget. */
  readonly maxInstances: number;
  /* ---- disc: a shallow hemisphere of florets ---- */
  /** dome radius / head radius */
  readonly domeRadiusFrac: number;
  /** how far the dome's pole stands above the disc plane / head radius */
  readonly domeLiftFrac: number;
  /** grid rings from the rim to the pole */
  readonly domeRings: number;
  /** grid columns around the head: what keeps the rim silhouette round */
  readonly domeSides: number;
  /** the paint's floret beads ACROSS the disc's diameter. The lattice is square
   * in the disc's own plane (forbHead.frag.glsl), so this is the bead count a
   * viewer counts: reference/daisy/ shows a closed cap of very many tiny
   * florets - a coarse lattice reads as a waffle at arm's length. */
  readonly discFloretsAcross: number;
  /* ---- ray florets (the "petals") ----
   * Coverage rule: the layers must CLOSE the head near the root only. At 40 %
   * of the petal length the angular gap is 2 pi r / petalsLower widened by the
   * yaw jitter, so
   *   2 petalWidthFrac * profile(0.4) >=
   *     (2 pi / petalsLower + yawJitterRad)(petalRootFrac + 0.4 petalLengthFrac)
   * (the unit test asserts it) - a gap there is a HOLE, because the card hands
   * its pixels to this mesh and the ground would show through the head.
   * Past that the straps must SEPARATE: at the tip radius the pitch arc minus
   * 2 petalWidthFrac is a visible slot of background (the test's second arm),
   * which is how the photos read - rays touching at the root, free at the end. */
  readonly petalsLower: number;
  readonly petalsUpper: number;
  /** stations along one petal (segments = stations - 1). It must resolve the
   * arc, the droop and the roll, so 5, not 3: 3 stations is a bent plane. The
   * ROUND tip is cut in the fragment shader, so no station is wasted on it. */
  readonly petalSegments: number;
  /** where a petal leaves the head, / head radius. It starts INSIDE the disc
   * rim (below the dome's surface there), so the crown closes the annulus: a
   * root outside the rim leaves a ring of clear air between disc and rays and
   * the ground shows through the head. */
  readonly petalRootFrac: number;
  /** radial length of a petal, / head radius */
  readonly petalLengthFrac: number;
  /** how high the petal arcs off the disc plane, / head radius */
  readonly petalArcFrac: number;
  /** how far the tip droops below the disc plane, / head radius */
  readonly petalDroopFrac: number;
  /** half-width at the WIDEST point (about 60 % along the petal), / head radius.
   * The strap narrows toward the root and keeps this width to the tip, where
   * the fragment shader cuts the round cap. */
  readonly petalWidthFrac: number;
  /** the lower layer sits this far BELOW the disc plane, / head radius: deep
   * enough that at the root radius it is under the dome's own surface, so the
   * layer is hidden until it pierces the rim. */
  readonly lowerDropFrac: number;
  /** the upper layer's root stands this far ABOVE the disc plane, / head radius
   * (it shares the lower layer's root radius, so it must clear it) */
  readonly upperLiftFrac: number;
  /** the upper layer's linear scale (length, width, arc and droop; NOT the
   * root radius, which stays outside the disc for both layers) */
  readonly upperScale: number;
  /** each petal's tip stands this far higher per index step, / head radius. The
   * straps overlap at the fringe (see the coverage rule above), and a staggered
   * tip keeps two neighbouring surfaces from ever being coplanar - a coplanar
   * overlap is a z-fighting line across the head. */
  readonly petalShingleFrac: number;
  /* ---- RANDOM PITCH FROM THE ROOT (docs/G12_REFERENCE_PASS.md "Daisy anatomy
   * target"): each whole ray rotates about the head's own tangent at its root by
   * an angle drawn from (minDeg, maxDeg) on hash12(aSeed, petal). Neighbours then
   * really pass through one another in 3D, which no tip stagger or droop can do.
   * petalShingleFrac is the tip-only stagger this replaces: it stays a config
   * choice (0 = off), because a coplanar overlap z-fights. ---- */
  readonly petalPitchMinDeg: number;
  readonly petalPitchMaxDeg: number;
  /** the midrib sinks below the two edges by this fraction of the half width: a
   * real shallow V (a printed crease cannot catch a raking sun). */
  readonly petalFoldFrac: number;
  /** the fold of the few strongly folded rays, same units: those read thin and
   * edge-on, as they do in daisy_pixabay.jpg. */
  readonly petalFoldMaxFrac: number;
  /** the share of rays that take petalFoldMaxFrac (the rest petalFoldFrac) */
  readonly petalFoldMoreShare: number;
  /** the edges wave along the length by this much, / head radius, each ray with
   * its own phase: a strap's edge is never a straight line. */
  readonly petalWaveFrac: number;
  /** the dome's meridian is the superellipse |r/R|^p + |z/H|^p = 1: p > 2 is the
   * flat-ish top and the steep rim of a real cap, and it is what makes the side
   * silhouette a raised half dome rather than a low saucer (p = 2 is a sphere). */
  readonly domeSuperP: number;
  /** how hard a bullet's flank leans into its bump normal (forbHead.frag.glsl). */
  readonly bulletNormalK: number;
  /** the rim ring: bulletRimCount REAL bullets (4 tris each) standing on the
   * dome's rim, bulletRimSizeFrac tall (head radii). A bullet's axis stands
   * bulletRimBaseRad off the OUTWARD radial (0 = flat out, pi/2 = straight up)
   * and each head leans its whole ring up to bulletRimLeanRad about that, keyed
   * on the head's own hash, so no two heads have the same edge. This is what
   * breaks the dome's smooth silhouette. */
  readonly bulletRimCount: number;
  readonly bulletRimSizeFrac: number;
  readonly bulletRimBaseRad: number;
  readonly bulletRimLeanRad: number;
  /* ---- the dome's REAL floret bullets: a SEPARATE instanced mesh ---- */
  /** domeBulletCount closed five-sided bumps (5 tris each) standing on the
   * dome's own gradient normal in a golden-angle spiral, placed area-uniformly
   * over the disc. They are the near view's relief; the painted florets
   * (headDiscPaint) stay the far view's, and both are drawn - the caps only
   * inside domeBulletNearM, which is why they are NOT part of the head
   * template: the head's triangle budget cannot carry them. */
  readonly domeBulletCount: number;
  /** a cap's RADIUS at the pole, head radii. It grows domeBulletGrowK x from the
   * pole to the rim, which is the reference's "rim bullets about 1.4x larger". */
  readonly domeBulletRadiusFrac: number;
  /** a cap's height over its OWN radius: under 1 is a wafer, over ~1.6 a spike. */
  readonly domeBulletHeightK: number;
  readonly domeBulletGrowK: number;
  /** metres: every cap inside domeBulletNearM, none past domeBulletFadeM. Each
   * cap is switched on by its own hash across that band and GROWS with it, so a
   * head beads up cap by cap as the camera walks in instead of all at once. */
  readonly domeBulletNearM: number;
  readonly domeBulletFadeM: number;
  /** how far a cap's axis leans off the dome normal, radians, hashed in yaw:
   * perfectly parallel bullets read as a machine-made grille. */
  readonly domeBulletLeanRad: number;
  /** how deep the base ring sinks below the dome's surface, as a share of the
   * cap's own radius, so no seam shows where the bullet leaves the disc. */
  readonly domeBulletSinkFrac: number;
  /** instance capacity: how many heads may wear caps at once. */
  readonly domeBulletMaxHeads: number;
  /* ---- per-petal variation, from hash12(aSeed, petal) ---- */
  /** yaw jitter, radians: the rays are not a gear wheel, so some bunch. */
  readonly petalYawJitterRad: number;
  /** length jitter, share of the length: it staggers the ray tips, so the
   * crown's silhouette is ragged instead of a gear. */
  readonly lengthJitter: number;
  /** droop jitter, share of the droop. Wide: in a real crown some rays hang,
   * some stand nearly out, and an even droop reads as a manufactured disc. */
  readonly droopJitter: number;
  /** per-petal roll about the petal's OWN long axis, radians, growing toward
   * the tip: two straps of one head then catch different light, and a rolled
   * tip shows its underside instead of one flat tone. */
  readonly petalRollJitterRad: number;
  /** the last quarter of a petal curls this far off its plane, / head radius,
   * with a per-petal sign: a ray floret never ends dead flat. */
  readonly petalCurlFrac: number;
  /** brightness spread between two petals of the same head */
  readonly shadeJitter: number;
  /* ---- the mesh's own palette ----
   * Linear-light albedos sampled from reference/daisy/ (see the values below):
   * a lit ray floret is clean white, its shade a COOL grey (R <= B, or the
   * crown reads pink), the disc's top golden yellow and its shadow side and
   * base deep gold. The card keeps its painted colours; the hand-over band is
   * 4.5-5.6 m, where neither head is close enough to compare swatches. */
  readonly petalLit: readonly [number, number, number];
  readonly petalShade: readonly [number, number, number];
  /** a bullet's lit top, sRGB (245,190,60), and the deep narrow gap between
   * bullets, sRGB (150,100,20): the gaps are dark from DEPTH, not drawn lines. */
  readonly bulletTop: readonly [number, number, number];
  readonly bulletGap: readonly [number, number, number];
  /** the reference photo's mean disc colour, sRGB (212,154,39) in linear light:
   * what the cap falls to once the floret grain is under 3 px wide. */
  readonly discFarMean: readonly [number, number, number];
  /** how far the side of the disc that turns from the sun falls toward the deep
   * gold of the bullet gaps (the soft dark flank in daisy_pixabay.jpg). */
  readonly discSunShade: number;
  /** the cap's base ring, where the rays stand, is occluded by the petals above
   * and by its own neighbouring florets: the albedo there falls to this share. */
  readonly domeBaseDark: number;
  /** how far that fall reaches in from the rim, as a share of the disc radius. */
  readonly domeBaseReach: number;
  /** a neighbour's cast shadow on a ray: cool sRGB (170,180,190), at this share
   * of the petal's own colour. No shadow pass (docs/G12_FLOWERS.md). */
  readonly neighbourShade: readonly [number, number, number];
  readonly neighbourDark: number;
  /** the ray's root is greyer with a trace of green (it leaves the receptacle,
   * not a white stem): the root's colour times this tint. */
  readonly petalRootTint: readonly [number, number, number];
  /** lengthwise grooves per ray floret, root to tip (the photos show 2-3). */
  readonly petalGrooves: number;
  /** the round tip: the two corners of a strap give way this far before the
   * midline reaches its tip, / petal length. Cut in the fragment shader, so
   * the silhouette is round at any petalSegments. */
  readonly petalTipRoundFrac: number;
  /** the lower layer's darkening (the upper layer lies over it) */
  readonly lowerDark: number;
  /** how dark the outer tip sits against the sky */
  readonly outerDark: number;
  /** how dark the two edges of a petal sit against its crest */
  readonly edgeDark: number;
  /** the collar where a petal leaves the disc */
  readonly contactDark: number;
  /* ---- the cap's own cast shade on the rays nearest it (there is no shadow
   * pass at this size): how far they fall where the dome stands between them and
   * the sun, and how far up the strap that shade reaches at a low sun, in ray
   * lengths (a high sun throws the rim only a short way). ---- */
  readonly domeCastDark: number;
  readonly domeCastReach: number;
  /** strength of the lengthwise grooves relative to the card's painted ones:
   * the mesh has real normals and can carry deeper furrows than a flat print. */
  readonly ridgeMul: number;
  /* ---- the ray's OWN width curve and tip cut (mesh only: the card keeps its
   * own uDaisyJ.z notch, untouched). The 11-07 side plate showed square-cut
   * tips and green holes between rectangle petals; both came from numbers the
   * mesh had borrowed or hardcoded. ---- */
  /** the ray's width at its root, as a fraction of petalWidthFrac: the strap
   * is almost full width out of the disc, so no grass shows between the roots */
  readonly petalRootWidth: number;
  /** the ray pinches to nothing over the first petalRootPinchT of its length */
  readonly petalRootPinchT: number;
  /** where the ray reaches full width, and where the tip taper starts */
  readonly petalWideT: number;
  /** the ray's width at t = 1, as a fraction of full width: a leaf end, not a
   * paddle */
  readonly petalTipTaper: number;
  /** the SHARE of ray florets that get a cut tip: 1.0 (the card's value) pulled
   * every tip centre down until the round M went flat and read as a square cut */
  readonly petalNotchShare: number;
  /** how deep that cut bites, in head-radius units */
  readonly petalNotchDepth: number;
  /** how far a ray's ambient is pulled to neutral: in the hill's shadow the sky
   * term alone lit the petals blue-violet */
  readonly petalAmbientNeutral: number;
  /** how far the KEY light is pulled to its own luminance on a ray floret: the
   * sun is warm and a white strap is not, so this is what stops the lit crown
   * going beige (measured on the plate, tools/lab_colour.py) */
  readonly petalKeyNeutral: number;
  /** share of the card's midrib shade the mesh keeps: the fold must read as a soft
   * trough, and the painted crease line looked like dirt */
  readonly petalFoldShade: number;
  /** width of that soft band, as a share of the half-strap (a wide band reads as
   * shading; a narrow one reads as a painted line) */
  readonly petalFoldWidthFrac: number;
  /** share of the ridge contrast carried in the albedo; the rest is normal only */
  readonly petalRidgeAlb: number;
  /** faint per-strap albedo noise, a share of the ray's white */
  readonly petalGrain: number;
  /** the bullet's own shading range and seam: (brightness of the flank turned from
   * the sun, brightness of the lit flank, ambient occlusion in the wall between two
   * bullets, width of the anti-aliased tail on the bead edge as a share of a pixel)
   */
  readonly bulletRelief: readonly [number, number, number, number];
  /* ---- the parts under the disc ----
   * The side view showed two holes: grass stars between the disc rim and the
   * ray roots, and clear air under the dome so the head floated. A ray floret
   * cannot close either (the coverage rule keeps the straps narrow at the
   * root), so the head carries two more parts, tagged through aLayer 3/4. */
  /** collar: a shallow cone under the disc, from collarInnerFrac (below the
   * disc's own skin) out to collarOuterFrac at collarZOutFrac, i.e. just under
   * the ray roots. Dark olive: it is in the head's own shade in both photos. */
  readonly collarSides: number;
  readonly collarInnerFrac: number;
  readonly collarOuterFrac: number;
  readonly collarZInFrac: number;
  readonly collarZOutFrac: number;
  readonly collarOlive: readonly [number, number, number];
  /** calyx: the receptacle cup, a frustum of calyxBracts quads from the
   * collar's underside down to the stem top - the bracts that join the head to
   * the stem, visible from below and from the side. */
  readonly calyxBracts: number;
  readonly calyxTopFrac: number;
  readonly calyxStemFrac: number;
  readonly calyxTopZFrac: number;
  readonly calyxStemZFrac: number;
  readonly calyxGreen: readonly [number, number, number];
  /* ---- paint terms the mesh needs a number for ---- */
  /** a little warm gain through a thin ray floret when the sun is behind it. */
  readonly petalTrans: number;
}
