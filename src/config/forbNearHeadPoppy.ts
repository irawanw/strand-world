/* forbNearHeadPoppy.ts - the near-geometry POPPY head, species slot `accentCup`
 * (docs/G13_HABITAT.md 7 "A1 poppy: build brief").
 * Purpose: every number that decides what a poppy head looks like and how it is lit,
 *   in one place, read by BOTH the CPU template builder
 *   (render/veg/nearHeadPoppyGeometry.ts) and the shaders
 *   (shaders/forbHeadPoppy.vert/frag.glsl) as uniforms - the yarrow's rule: the
 *   builder bakes the head from these lines and the shader only turns it, so the
 *   silhouette the test asserts is the silhouette the render produces.
 * The brief's structure, in the order the builder lays it:
 *   a. FOUR petals, two big outer and two smaller inner, broad obovate, overlapping
 *      into a shallow bowl (hq_ref2: the front head is one bowl, not a pinwheel);
 *      thin and crinkled, with fine radial veins and a wavy uneven margin;
 *   b. a ring of 60-100 dark stamens on fine filaments, curling in over the ovary;
 *   c. an urn-shaped ovary with a flat crown of 8-12 purple stigma rays;
 *   d. 1-3 pale hairy ovoid buds nodding on a hooked crook (the lab shows one);
 *   e. petals transmit light: backlit they go orange (the translucency term).
 * Colours: every triple below is LINEAR light, converted from the sRGB means the
 *   planner measured at full res on reference/hq_ref2.jpg (close, soft light) and
 *   reference/hq_ref3.jpg (field, sun) - the pairs are in docs/TUNING.md. The lab
 *   gate is +/-12 per channel on the LIT PETAL against hq_ref2's (252,68,39).
 * Inputs: none (a plain typed constant).
 * Outputs: NEAR_HEAD_POPPY_V1 and NearHeadPoppyConfig.
 * Invariants:
 *   - ONE instanced draw: petals + stamens + ovary + crown + bud, and a hidden part
 *     COLLAPSES to zero area in the vertex shader instead of being discarded;
 *   - the packed per-vertex attributes stay at the yarrow's seven slots (position,
 *     aStrap, aCard, aCentre, aNormal, aMisc, aRK) - the yarrow hit ANGLE's attribute
 *     ceiling at eight and failed to LINK, so a poppy part that wants a new number
 *     goes into aRK/aMisc, never into a new attribute;
 *   - no RNG: hash12(plantKey, aStrap) drives every "random" number, so the template,
 *     the test and the render agree exactly;
 *   - the species is not in the shipped field yet (config/forbs.ts gives it no share),
 *     so the unarmed world and every golden plate are unchanged.
 * How to change safely: a number here moves the builder, both shaders and the test
 *   together; re-shoot `STRAND_LAB_QUERY=plant=poppy tools/lab_shots.sh` and read the
 *   sheet beside bench/review/refcrops/ref2_head45.png. */

/** one constant per species, as config/forbNearHeadYarrow.ts does */
export interface NearHeadPoppyConfig {
  /* ---- the plant, metres (the brief: head 5-10 cm, stem 40-70 cm, wiry 2-3 mm) ---- */
  /** the open head's diameter, metres, low and high of the range */
  readonly headDiamM: readonly [number, number];
  /** the stem's diameter, metres (wiry: 2-3 mm) */
  readonly stemWidthM: number;
  /* ---- the petals (brief: 4 broad obovate petals in a shallow bowl) ---- */
  /** petals per head, and how far apart their azimuths are (deg); 4 x 90 = a cross */
  readonly petalCount: number;
  readonly petalAzimJitterDeg: number;
  /** the outer pair's lean out of the vertical (deg): 90 would be flat, the photo's
   * outer petals sit about 55 deg out of upright */
  readonly tiltOutDeg: number;
  /** the inner pair's lean: more upright, so the bowl closes over the stamens */
  readonly tiltInDeg: number;
  /** the inner pair's length as a share of the outer's */
  readonly scaleIn: number;
  /** the petal's length in head-radius units (the head radius = the plant's own) */
  readonly petalLen: number;
  /** the petal's angular half-width at its widest, RADIANS. Four petals fill the head,
   * so this is well over a quarter turn: 2 * 1.15 rad = 132 deg at the widest, which is
   * how much a poppy's petals OVERLAP (each edge lies under its neighbour), and
   * `tipRound` takes the rim back to 2 * 0.63 rad = 72 deg, leaving a 18 deg notch
   * between four rims - what hq_ref2's head measures. Narrow the arc and the head is a
   * four-blade propeller; `nearHeadPoppyGeometry.test.ts` pins both angles. */
  readonly petalArcRad: number;
  /** where along the petal (0 base .. 1 tip) it is widest, and how round the tip is */
  readonly peakT: number;
  readonly tipRound: number;
  /** how much of the arc the petal's CLAW (its foot on the ovary) keeps: the brief's
   * obovate shape narrows hard to the base, so the petal starts as a stalk */
  readonly baseArcFrac: number;
  /** the bowl: how far the petal's surface bows along its own normal, in units where
   * 1 = one head radius (the photo's head is a shallow cup, not a flat cross) */
  readonly bowlDepth: number;
  /** the crinkle: fine radial veins, `veinCount` of them across the petal, with this
   * amplitude along the normal (small: the photo's petals are wrinkled, not fluted) */
  readonly veinCount: number;
  readonly veinAmp: number;
  /** the wavy uneven margin: the rim scallops in and out by `waveFrac` of the petal's
   * radius over `waveFreq` waves across it, and only in the outer part where the ref's
   * margin is crinkled */
  readonly waveFreq: number;
  readonly waveFrac: number;
  readonly edgeFlap: number;
  /** the mesh resolution of one petal: across x up quads */
  readonly segsAcross: number;
  readonly segsUp: number;
  /** how far a petal's colour is held toward the LIT end of the ramp (0 = the deep
   * fold red everywhere, 1 = the lit triple everywhere) */
  readonly petalHold: number;
  /** the dark basal blotch some poppies carry: its share of the petal's length, and
   * the share of plants that show it (the brief: 0 for the hq_ref2 look) */
  readonly blotchLen: number;
  readonly blotchShare: number;
  /* ---- the stamens (brief: 60-100 dark stamens on fine filaments) ---- */
  readonly stamenCount: number;
  /** the ring the filaments rise from, and where they end, head-radius units */
  readonly stamenBaseR: number;
  readonly stamenTopR: number;
  /** how tall a filament is, and how far its top curls back IN over the ovary */
  readonly stamenH: number;
  readonly stamenCurl: number;
  /** the filament's width, head-radius units (2-3 mm on a 40-70 cm stem) */
  readonly stamenWidth: number;
  readonly stamenSegs: number;
  /** the anther's own dot at the filament's tip: its diameter, head-radius units */
  readonly antherDiam: number;
  /* ---- the ovary (brief: urn-shaped, flat crown of 8-12 stigma rays) ---- */
  readonly ovaryR: number;
  readonly ovaryH: number;
  /** the urn's waist: the narrowest radius, at 0.45 of the height, head-radius units */
  readonly ovaryWaist: number;
  /** the lathe's resolution, and the crown's radius (the flat disc the rays sit on) */
  readonly ovarySegs: number;
  readonly crownR: number;
  /** how far the flat crown stands above the urn's mouth, head-radius units (a hair,
   * just enough that the disc never z-fights with the lathe's top ring) */
  readonly crownRise: number;
  /** 8-12 rays, and how wide a ray is as a share of the crown */
  readonly stigmaRays: number;
  readonly stigmaWidth: number;
  /* ---- the bud (brief: 1-3 pale hairy ovoids nodding on a hooked crook) ---- */
  /** the lab shows one bud beside the head; the field gets 1-3 per plant later */
  readonly budShow: number;
  readonly budR: number;
  readonly budLen: number;
  /** where the bud sits: out from the head's axis, and below the open head */
  readonly budOffsetR: number;
  readonly budOffsetZ: number;
  /** how far it nods over (deg) and the crook's hook, head-radius units */
  readonly budNodDeg: number;
  readonly budCrook: number;
  /** the bud's azimuth, deg: between two petals, so it is not hidden by one */
  readonly budAzimDeg: number;
  /** the share of plants whose bud has ripened into a bare urn capsule */
  readonly capsuleShare: number;
  /** the hairs: an alpha fringe `budFringe` of the ovoid's radius wide, `budFuzzFreq`
   * hairs per radian at the silhouette */
  readonly budFringe: number;
  /** the ovoid's tessellation, around and along: 10 around showed the bud as a flat
   * faceted polygon against the ref's smooth ovoid */
  readonly budSegs: number;
  readonly budRows: number;
  /** the crook's half-width, head-radius units: a 2 mm pedicel on a 5 cm head radius
   * is 0.02 of it. It was stamenWidth * 1.6, which is sub-pixel - the bud hung from
   * nothing (the first bud plate) */
  readonly crookHalfWidth: number;
  readonly budFuzzFreq: number;
  /* ---- the per-plant spread, mean 0 ---- */
  readonly headYawRad: number;
  readonly sizeJitter: number;
  readonly azimJitterRad: number;
  readonly seatJitter: number;
  /* ---- the hand-over with the far card (no pop: the card gives up exactly the
   * pixels the mesh takes, on the same bayer threshold) ---- */
  readonly cardDotR: number;
  readonly cardLobe: number;
  readonly cardAA: number;
  readonly radiusM: number;
  readonly fadeFromM: number;
  readonly fadeToM: number;
  /* ---- the paint, LINEAR light (the photo's sRGB in each comment) ---- */
  /** petal LIT, sRGB (252,68,39) - the lab gate's target */
  readonly petalLitCol: readonly [number, number, number];
  /** petal fold/shade, sRGB (250,50,25): a deeper, more saturated red, NOT a darker one */
  readonly petalDeepCol: readonly [number, number, number];
  /** the field-sun petal, sRGB (224,25,11) - held back, so the lab median can land on
   * the soft-light ref instead of burning to white under the game's sun */
  readonly petalSunCol: readonly [number, number, number];
  /** the fold's core and the shadow under the petals, sRGB (192,33,39) and (60,16,10) */
  readonly petalFoldCol: readonly [number, number, number];
  readonly deepCol: readonly [number, number, number];
  /** the stamens, sRGB (93,19,14) - near black, the brief's own words */
  readonly stamenCol: readonly [number, number, number];
  /** the ovary's crown, sRGB (232,203,31) yellow-green */
  readonly ovaryCol: readonly [number, number, number];
  /** the stigma rays, sRGB (74,38,86) purple (the ref's rays are too small to sample
   * cleanly at 8000 px, so this is the brief's "purple", not a measured mean) */
  readonly stigmaCol: readonly [number, number, number];
  /** the bud, sRGB (240,232,190) - the photo's bud measures (216,205,133); the albedo is raised so the
   * tonemapped plate lands there pale hairy ovoid; the ripe capsule (118,92,55) */
  readonly budCol: readonly [number, number, number];
  readonly capsuleCol: readonly [number, number, number];
  /** the stem and the crook, sRGB (158,151,36) */
  readonly stemCol: readonly [number, number, number];
  /** backlit transmission, sRGB (255,120,40) orange, at `transmitGain` */
  readonly transmitCol: readonly [number, number, number];
  readonly transmitGain: number;
  /* ---- the light terms (the yarrow's, so the two species cannot drift apart) ---- */
  /** the diffuse floor: a petal turned away keeps colour instead of going black */
  readonly shadeFloor: number;
  /** the hemisphere ambient's gain, and the key's */
  readonly ambGain: number;
  readonly keyGain: number;
}

export const NEAR_HEAD_POPPY_V1: NearHeadPoppyConfig = {
  headDiamM: [0.05, 0.1],
  stemWidthM: 0.0025,
  petalCount: 4,
  petalAzimJitterDeg: 12,
  tiltOutDeg: 76,
  tiltInDeg: 70,
  scaleIn: 0.88,
  petalLen: 0.9,
  petalArcRad: 1.26,
  peakT: 0.66,
  tipRound: 0.52,
  baseArcFrac: 0.24,
  bowlDepth: 0.22,
  veinCount: 9,
  veinAmp: 0.042,
  waveFreq: 6.2831853,
  waveFrac: 0.11,
  edgeFlap: 0.035,
  /* a petal's rim is an ARC, not a chord */
  segsAcross: 16,
  segsUp: 10,
  petalHold: 0.62,
  blotchLen: 0.3,
  blotchShare: 0.0,
  stamenCount: 100,
  stamenBaseR: 0.105,
  stamenTopR: 0.2,
  stamenH: 0.22,
  stamenCurl: 0.14,
  stamenWidth: 0.014,
  stamenSegs: 3,
  antherDiam: 0.03,
  ovaryR: 0.095,
  ovaryH: 0.15,
  ovaryWaist: 0.082,
  ovarySegs: 12,
  crownR: 0.078,
  crownRise: 0.004,
  stigmaRays: 12,
  stigmaWidth: 0.1,
  budShow: 1,
  budR: 0.3,
  budLen: 0.62,
  budOffsetR: 1.15,
  budOffsetZ: 0.3,
  budNodDeg: 38,
  budCrook: 0.45,
  budAzimDeg: 110,
  capsuleShare: 0.2,
  budFringe: 0.22,
  crookHalfWidth: 0.026,
  budSegs: 16,
  budRows: 8,
  budFuzzFreq: 16,
  headYawRad: 0.9,
  sizeJitter: 0.24,
  azimJitterRad: 0.22,
  seatJitter: 0.01,
  /* the band the card gives up: the poppy head is bigger than a daisy's, so the mesh
   * takes over further out (the window must contain fadeToM or a head dissolves with
   * no instances left to draw it). */
  /* ---- the FAR card (the mesh hands over at radiusM; this is what the forb card
     paints for species 3 until then, docs/G13_HABITAT.md 7) ---- */
  /** the dark dot's radius as a fraction of the card: the stamen ring plus the ovary
   * is about 45 % of the head, so 0.22 of the radius */
  cardDotR: 0.22,
  /** how deep the four-petal margin is cut into the disc, same units: enough to break
   * the circle at the 10-25 px a head covers at 3-6 m, invisible at 20 m (3 px) */
  cardLobe: 0.06,
  /** extra antialias band on the dot's edge, so it does not crawl as the plant moves */
  cardAA: 0.02,

  radiusM: 6.4,
  fadeFromM: 5.6,
  fadeToM: 6.4,
  petalLitCol: [1.0, 0.045, 0.02],
  petalDeepCol: [0.956, 0.032, 0.01],
  petalSunCol: [0.745, 0.01, 0.003],
  petalFoldCol: [0.527, 0.015, 0.02],
  deepCol: [0.045, 0.005, 0.003],
  stamenCol: [0.16, 0.02, 0.012],
  ovaryCol: [0.92, 0.6, 0.005],
  stigmaCol: [0.068, 0.019, 0.093],
  budCol: [0.871, 0.807, 0.5156],
  capsuleCol: [0.181, 0.107, 0.038],
  stemCol: [0.342, 0.309, 0.018],
  transmitCol: [1.0, 0.12, 0.012],
  transmitGain: 0.55,
  shadeFloor: 0.55,
  ambGain: 1.0,
  keyGain: 1.0
};
