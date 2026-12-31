/* oakBark.ts - the SC2b row: the SPACE-COLONIZE oak's own procedural bark (OAK2-SC2b).

Why this file exists next to `barkOak.ts` (the L4 row): L4 baked ONE tileable map and
tiled it, and the planner rejected that twice (L4: isotropic blotches; L10pub: the same
squiggle every ~0.6 m, a tick band at every tile seam, closed rings on thin limbs, the
same moss chevron repeating). The SC tree's bark is therefore baked ONCE PER TREE into an
atlas with no tiling at all, from the tubes (render/veg/scBarkAtlas.ts), with the pattern
evaluated at the 3D surface point (render/veg/scBarkPattern.ts).

SC-P (user 05:35): everything that scales with the tree is a function of heightM - the
texel density (the atlas is a fixed pixel budget, so a bigger tree gets fewer px per
metre), the plain-limb threshold (a fraction of the trunk radius) and the moss band (a
fraction of the height). Bark PLATES are physical: an English oak's plates are 3-8 cm on a
4 m sapling and on a 20 m veteran, so `plateWidthM` and `grainM` stay metres.

How to change safely: one number per line, with its unit and what it is for. The baker
reads nothing but this row; nothing here is read per frame. */

export interface OakBarkSc {
  /* ---- the atlas ---- */
  /** Square pixel budget for the whole per-tree atlas (the brief's aim: <= 2048). */
  /** SC2c (planner 08:35): which bark the SC mesh wears. 'scan' = the CLEANED scan (moss streak,
   * knots and the large light/dark zones taken out by tools/bark_clean.py) hex-tiled so the image
   * itself cannot repeat; 'raw' = the shipped maps, kept as the A/B control; 'atlas' = SC2b's
   * per-tree procedural bake, kept behind this one switch - nothing was deleted. */
  barkSource: 'scan' | 'raw' | 'atlas';
  /** SC2d (item d, ref4 relief): the scan's own normal map is shallow on a 0.6 m tile. This scales
   * the fetched normal's xy (`uHero.w`) for the SC mesh only, so the fissures read deep at ~1 m tile. */
  scanNormalGain: number;
  /** SC2d: the cleaned scan on the SC mesh, as a gain on the bark albedo (`uHeroGain.x`). Measured on
   * the bark plate: the scan's own mean put the trunk patch at p50 44.8 against ref4's dark grey-brown
   * (~34), so the tile comes in darker rather than the lighting being bent for the whole scene. */
  scanGain: number;
  /** SC2d: how much of the moss rule the scan bark wears. At the atlas row's full 0.85 the moss pushed
   * the trunk's G/R to 0.903, over the 0.82-0.88 band - moss is a crust here, not a coat. */
  scanMossFrac: number;
  /** hextile rotStrength: how far a cell's copy of the scan turns, as a fraction of pi. Bark has a
   * grain direction, so 0.09 caps it near +/- 8 degrees - enough to break the lattice. */
  hexRot: number;
  /** hextile cellTiles: one hex cell is this many scan tiles across. */
  hexCellTiles: number;
  /** SC2e (planner 09:16 item 2): the hex blend exponent. The paper's 7 makes the crossing sharp,
   * which the ground wants; on bark the three copies differ in ROTATION, so a sharp crossing puts a
   * 1-px hairline along every cell border (the dotted lines on the bark plate). 3.5 spreads the
   * crossing over a few texels - still no repeat, no line. */
  hexWeightExp: number;
  /** SC2e (planner 09:16 item 1): anisotropy of the scan maps on the SC mesh. Each hex copy's uv goes
   * through its own rotation, so with anisotropic filtering the three copies pick DIFFERENT mip levels
   * and the border between them is a step in brightness - the ruler-straight line across the trunk in
   * `full`. Isotropic fetches pick the level from the gradient MAGNITUDE, which rotation preserves. */
  scanAniso: number;
  /** heroMoss's up-power (uMoss.y): how fast moss falls off as a face turns away from up. */
  mossUpPow: number;
  atlasMaxPx: number;
  /** Texel density for trunk and leaders, px per metre. Derived from the pixel budget and
   * the tree's surface area, so a 20 m oak still fits in one atlas (SC-P). */
  pxPerM: number;
  /** Chains thinner than this FRACTION of the trunk radius share one plain smooth strip
   * (the brief's "r < 2 cm"): twigs are grey-brown and smooth in ref10/ref11. */
  plainRadiusFrac: number;
  /** Width and height in px of the shared plain strip. */
  plainStripPx: number;
  /** Padding in px between atlas rectangles, so bilinear filtering cannot bleed a chain
   * into its neighbour. */
  padPx: number;

  /* ---- the plates: anisotropic, stretched along the LOCAL BRANCH AXIS ---- */
  /** Plate width across the branch, metres (ref4/ref5: 3-8 cm). */
  plateWidthM: number;
  /** How much the domain is stretched ALONG the axis: plates come out plateWidthM *
   * plateStretchM long (10-40 cm). The one and only anisotropy - L4's isotropic noise is
   * what made leopard blotches and closed rings. */
  plateStretch: number;
  /** Low-frequency domain warp, metres: how far a furrow may wander sideways along the
   * axis so plates meander, split and join instead of running dead straight. */
  warpM: number;
  /** The warp's own feature size, metres (must stay >> plateWidthM: low frequency only). */
  warpFeatureM: number;
  /** Normal-map strength across a plate (u = round the limb, in texels of height). */
  normalU: number;
  /** Normal-map strength ALONG the limb (v): gentler, because plates are 6.5x longer that way. */
  normalV: number;
  /** Micro grain INSIDE a plate, metres (2-5 mm): the only isotropic term, per the brief. */
  grainM: number;
  /** How much the grain moves the height, relative to a full furrow. */
  grainWeight: number;
  /** How much of the furrow depth survives as a crease between two plates. */
  creaseWeight: number;
  /** How deep a fissure cuts the plate (0 = flat bark, 1 = the crack goes to the furrow colour). */
  crackWeight: number;
  /** SC2b-fix: how far (in cell units of F2-F1) a crack reaches. Oak fissures are 1-2 cm wide, so
   * this is a THRESHOLD BAND, not a ramp: 0.06-0.10 reads as a narrow deep crack. */
  fissureW: number;
  /** SC2b-fix: feature length of the SHORT cross cracks that break a plate every 5-20 cm (ref4). */
  crossCrackM: number;

  /* ---- girth rule: thin limbs are smooth ---- */
  /** Below this radius a limb gets no fissure at all (metres... but see plainRadiusFrac:
   * this is the SOFT end of the ramp, the smoothstep where the fissure starts). */
  girthFromM: number;
  /** At and above this radius the fissure is full depth. */
  girthToM: number;

  /* ---- colours and shading (linear, as the hero program wants) ---- */
  /** Linear plate-ridge colour. Measured on the bark view, NOT guessed: the shader multiplies this
   * by the hero tree's own aBark (a warm brown), so a row that looks grey in here lands red-brown on
   * screen - the SC2b luma gate (bark p50 ~34, trunk G/R 0.82-0.88, ref4) needs the green raised
   * ABOVE the red here to come out grey-brown there. */
  albedoRidge: [number, number, number];
  /** Linear furrow colour: the crack between plates, dark but not black, same grey-green lean. */
  albedoFurrow: [number, number, number];
  roughRidge: number;
  roughFurrow: number;

  /* ---- moss and lichen, baked into the same atlas by rules, never a tiled mask ---- */
  /** Sun azimuth (rad) moss avoids: moss prefers the side away from the sun. */
  mossSunAzimuthRad: number;
  /** Moss band: the lowest this FRACTION of the tree's height (0-1.5 m at 12.6 m). */
  mossLowFrac: number;
  /** Crotches: moss also collects on the upper faces where a limb leaves its parent. */
  mossCrotchFrac: number;
  /** Moss patch feature size, metres - >= 0.3 m per the brief, so no repeating chevron. */
  mossFeatureM: number;
  mossWeight: number;
  /** Linear moss green: clearly green against grey-BROWN bark (ref4), not just darker. */
  mossColour: [number, number, number];
  /** Lichen: grey-green patches on the plate RIDGES only (above this furrow height). */
  lichenRidgeMin: number;
  lichenFeatureM: number;
  lichenWeight: number;
  lichenColour: [number, number, number];

  /** Everything seeded from one number, so the same tree bakes the same bytes. */
  seed: number;
}

/** The whole bark row from ONE height (SC-P). The pixel budget is fixed, the surface area
 * goes as height^2, so the density that fits is proportional to 1/height. */
export function oakBarkAt(heightM: number): OakBarkSc {
  const areaFrac = 0.754; // measured: patterned bark surface = 0.754 * heightM^2 m^2
  const pxPerM = Math.max(64, Math.min(256, Math.round(Math.sqrt(4_194_304 / (areaFrac * heightM * heightM)) * 0.85)));
  return {
    scanNormalGain: 1.7,
    scanGain: 0.85,
    scanMossFrac: 0.6,
    barkSource: 'scan',
    hexRot: 0.09,
    hexCellTiles: 1,
    hexWeightExp: 3.5,
    scanAniso: 1,
    mossUpPow: 1.6,
    atlasMaxPx: 2048,
    pxPerM,
    plainRadiusFrac: 0.021, // 1 cm on the shipped trunk: above that a chain gets real bark
    plainStripPx: 48,
    padPx: 2,
    plateWidthM: 0.055,
    plateStretch: 6.5,
    warpM: 0.09,
    warpFeatureM: 0.9,
    // SC2b-fix: 26 was the SHINE - a high-strength 8-bit normal map turns any ramp into terraces.
    normalU: 6,
    normalV: 3,
    grainM: 0.0035,
    grainWeight: 0.16,
    creaseWeight: 0.55,
    crackWeight: 0.85,
    fissureW: 0.085,
    crossCrackM: 0.11,
    girthFromM: 0.05,
    girthToM: 0.25,
    // SC2b-fix: grey-BROWN, R >= G. The old [0.44 0.505 0.375] had G > R, which is OLIVE, and the
    // plate read yellow-olive. The texture is flagged SRGBColorSpace, so these are sRGB-ish fractions
    // picked by measuring the bark plate's p50 against ref4 (~34), not by naming them "linear".
    albedoRidge: [0.3, 0.26, 0.22],
    albedoFurrow: [0.06, 0.05, 0.045], // near-black fissures, 1-2 cm wide (ref4/ref5)
    roughRidge: 0.9, // oak bark is matte; 0.72 gave the trunk a specular sheen (planner item 3)
    roughFurrow: 0.9,
    mossSunAzimuthRad: 2.4,
    mossLowFrac: 0.119, // 1.5 m at 12.6 m
    mossCrotchFrac: 0.04,
    mossFeatureM: 0.45,
    mossWeight: 0.85,
    mossColour: [0.13, 0.24, 0.075],
    lichenRidgeMin: 0.62,
    lichenFeatureM: 0.16,
    lichenWeight: 0.3,
    lichenColour: [0.33, 0.35, 0.29], // FAINT grey-green on the plate tops, not a bright lichen coat
    seed: 51991,
  };
}

/** The shipped row: the lab's 12.6 m oak. */
export const OAK_BARK_SC_V1: OakBarkSc = oakBarkAt(12.6);
