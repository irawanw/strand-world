/* config/forbs.ts - the numbers for the three forb species (dandelion, oxeye
 * daisy, yarrow): a toothed rosette, 1-3 stems, one head per stem. The
 * placement RULE is world/scatter/forbs.ts (pure, unit-tested); this file is
 * only its numbers, exposed in the debug panel (dev.ts). Cells stream (a
 * clump field is ~200 clumps, not 70k blades), not a fixed lattice.
 * The head card's own shape and paint numbers live in `config/forbHeads.ts`.
 * Units: metres, seconds, radians. How to change safely: `farM <= windowM/2 -
 * cellM` keeps the far dissolve finished before a cell could be evicted (the
 * no-pop rule); the triangle gate counts plants x trisPerPlant. */
import { FORB_HEADS_V1 } from './forbHeads';
import { PLUME_V1 } from './grass/plume';
export const FORBS_V1 = {
  /** Master switch mirror of `?dan=0` (the GPU/look A/B). */
  enabled: true, // the forb field ships; `?dan=0` still turns it off for an A/B

  /* ---- the streaming window ---- */
  window: {
    /** Clump cells are 2 m squares; the window is `side` x `side` of them. */
    cellM: 2,
    side: 27,
    /** Cells further than this from the camera are evicted next sweep. */
    evictM: 28,
    /** Cells baked per frame at minimum, then until `bakeBudgetMs` expires. */
    bakeFloor: 16,
    bakeBudgetMs: 2,
    /** Instance cap: the tris gate is maxInstances x trisPerPlant <= 300 k
     * (1900 x 152 = 289 k). Over the cap the farthest cells drop. */
    maxInstances: 1900,
    /** AGL gate (the near-lattice rule): no flower draw from a flying cam. */
    maxAglM: 2.5
  },

  /* ---- the plant FORMS: one species
     per clump, sizes from that species' table. Species ids: 0 dandelion,
     1 oxeye daisy, 2 yarrow - the same order forb.frag uses for vSpecies. ---- */
  species: {
    /** share of clumps per species; must sum to 1 (unit-tested) */
    share: { dandelion: 0.55, daisy: 0.45, yarrow: 0, poppy: 0, grassPlume: 0 }, // yarrow share 0: out of the field, its code stays live for the lab
    dandelion: {
      /* The table sits at the UPPER end of each species' real range: a head drawn
       * at the botanical minimum measured ~2 cm against a 4-5 cm reference (the
       * CPU lerps headDiamM per plant, per species). */
      headDiamM: [0.075, 0.085], // GAME SCALE: the card is the head plus its ray fringe, so the disc is ~0.62 of this (a real 5 cm flower head reads as a 1 px dot at 20 m)
      stemHeightM: [0.45, 0.65], // the scape stays under the sward; the head reads because the sward is tucked under the clump, not because the stem is tall
      stems: [1, 3],
      leaves: [5, 8], // round 6 job 3: 10 at 30 cm overlapped into one solid star
      leafLenM: [0.2, 0.3],
      leafWidthFrac: 0.24, // round 7: broad triangles, not spikes
      /* round 6 job 3: the dandelion's OWN leaf colour (uDandLeafCol). dan_leaf is a
       * matte sage, far paler and yellower than the shared `colour.leaf` - the photo's
       * lit blade is (168,161,94) in full sun and (99,109,59) in part shade, and its
       * midrib (161,152,89). The daisy and yarrow keep reading `colour.leaf`, so their
       * plates are byte-identical. Tune on dand_leaf_vs_ref.png. */
      leafCol: [0.138, 0.175, 0.068], // sRGB (104,116,74)
      leafTiltRad: [0.03, 0.15],
      /* (docs 2.4): lean off vertical, plus the tip bend; dandelions STAND. */
      stemLeanRad: [0.0, 0.18],
      stemCurveRad: 0.0,
      stemRound: 0.4, // round 6 item 7: the thick scape must read as a cylinder
      /* round 6 job 2 + 3: the runcinate edge, carved in the FRAGMENT (forb.frag.glsl
       * leafAlbedo) inside the vertex envelope. Six vec4s, in the order the shader
       * documents: A (where the end lobe starts, its fall-off power, its width at the
       * base, lobes per side), B (sinus depth, the tip's rise, the lobe's size at the
       * root / near the tip), C (teeth per leaf, tooth amplitude, the other flank's
       * phase, the per-leaf jitter), D (side-vein darkening, the vein's slope, the
       * RIB's lift, the SHEAR), E (petiole length, petiole half-width, rib half-width
       * at the base, rib taper), F (the shaded flank's fold darkness, the per-leaf
       * brightness spread, the surface-noise frequency, its amplitude). From dan_leaf.
       * THE SHEAR (D.w) is the number that makes the lobes point BACK: the lobe test
       * reads t + shear * s, so the further out along a flank, the lower the t it
       * samples, and every tip hooks toward the rosette. */
      leafCarveA: [0.68, 1.3, 0.95, 3.0],
      leafCarveB: [0.16, 0.12, 0.35, 0.7],
      leafCarveC: [20.0, 0.015, 0.37, 0.2],
      leafCarveD: [0.12, 0.55, 0.18, 0.15],
      leafCarveE: [0.15, 0.08, 0.07, 0.7],
      leafCarveF: [0.45, 0.15, 22.0, 0.08],
      /* the vertex envelope mixes toward a FULL width: the lobes reach t 0.85 and the
       * sine envelope is at 0.46 there, so without this the carve is clipped flat. */
      leafFlat: 0.55
    },
    daisy: {
      headDiamM: [0.08, 0.095], // GAME SCALE: card = disc + petal tips; a real oxeye is 5-6 cm across
      stemHeightM: [0.6, 0.85], // oxeye daisy 55-85 cm; the head clears the sward because of the clump tuck
      stems: [1, 2],
      leaves: [5, 7],
      leafLenM: [0.06, 0.1],
      leafWidthFrac: 0.3,
      leafTiltRad: [0.2, 0.5],
      stemLeanRad: [0.0, 0.05], // ref 09: the daisy stem is thin and STRAIGHT
      stemCurveRad: 0.05, // (a dandelion's is thicker but also bare and straight)
      stemRound: 0.0, // a 3 mm ribbon shows no rounding
      leafFlat: 0.0 // the spoon fits the lanceolate envelope
    },
    yarrow: {
      headDiamM: [0.08, 0.1], // yarrow umbel: 8-10 cm (fix (b))
      stemHeightM: [0.6, 0.9], // yarrow 60-90 cm: the tallest of the three
      stems: [1, 3],
      leaves: [5, 8],
      leafLenM: [0.08, 0.15],
      leafWidthFrac: 0.18,
      leafTiltRad: [0.5, 0.9],
      /* M2: yarrow stands ERECT (Achillea millefolium: an unbranched ridged
       * stalk, the flat corymb held level over the sward). The old 0.5 rad arc
       * bowed the whole umbel sideways, so the bunches stacked in one plane
       * instead of a level mass, and the head sank into the grass (ref 09:
       * heads sit above the sward on a visible stem). */
      stemLeanRad: [0.0, 0.1],
      stemCurveRad: 0.12,
      stemRound: 0.0,
      leafFlat: 0.0 // the feathery frond fits the lanceolate envelope
    },
    /* POPPY (docs/G13_HABITAT.md 7, Papaver rhoeas): 40-70 cm wiry stem, head
     * 5-10 cm, a basal rosette of lobed leaves. In the FIELD it wears the shared
     * ribbon envelope: the leaves are the lanceolate ones (the real leaf is deeply
     * pinnately lobed, which the far card cannot show at 3 m), and the stem is thin
     * and only slightly rounded because 2.5 mm of ribbon cannot read as a cylinder.
     * The hair fringe the brief asks for is NOT implemented - listed in
     * docs/TUNING.md as an open item. */
    poppy: {
      headDiamM: [0.05, 0.1], // the brief's real 5-10 cm; the card IS the head, no ray fringe to inflate it
      stemHeightM: [0.4, 0.7], // 40-70 cm
      stems: [1, 3],
      leaves: [4, 7],
      leafLenM: [0.09, 0.18],
      leafWidthFrac: 0.22,
      leafTiltRad: [0.05, 0.3], // a half-raised basal rosette
      stemLeanRad: [0.0, 0.14],
      stemCurveRad: 0.08,
      stemRound: 0.3,
      leafFlat: 0.0
    },
    /* GRASS PLUME (R2 CP2.7, docs/realism/R2_grass.md): a tall narrow culm
     * (0.55-0.95 m, the brief's stalkM) ending in a seed spike drawn as two
     * crossed textured cards - no near-head mesh, no disc. The rosette is the
     * narrow, upright one: at this height the leaves mostly read as sward. */
    grassPlume: {
      headDiamM: [PLUME_V1.cardHM, PLUME_V1.cardHM], // the card IS the head (the poppy's rule)
      stemHeightM: PLUME_V1.stalkM,
      stems: [1, 1],
      leaves: [3, 5],
      leafLenM: [0.28, 0.5],
      leafWidthFrac: 0.1, // a blade, not a ribbon
      leafTiltRad: [0.05, 0.35], // stands fairly straight
      stemLeanRad: [0.0, 0.08], // a culm nearly vertical
      stemCurveRad: 0.05,
      stemRound: 0.25,
      leafFlat: 0.0
    }
  },

  /* ---- shared FORM fields (the species tables above own the sizes) ---- */
  plant: {
    /* The species tables own leaf size/lay, stems, stem height and head
     * diameter; the leaf EDGE is carved in the FRAGMENT (docs 2.4). */
    /** stem width, metres, PER SPECIES: ref 09's stalks are ~1/25 of a head and
     * the dandelion's is thicker than the daisy's; 6 mm read as flat bars at 3 m */
    /* The dandelion's scape is 6.5 % of the head diameter in dan_low3, ours was
     * 3.8 %: 4 mm -> 6.4 mm. The daisy and yarrow stay thin (ref 09). */
    stemWidthM: { dandelion: 0.0064, daisy: 0.003, yarrow: 0.003, poppy: 0.0025, grassPlume: 0.003 },
    /** round 6 item 7: how far a stem's normal leans toward the SIDE of the ribbon
     * it is drawn on, which is the normal a CYLINDER of that width would have - a
     * flat strip reads flat from above and pale+banded from the side, where the key
     * grazes it. The number lives PER SPECIES (`stemRound` in the species tables):
     * only the thick dandelion scape can show it, a 3 mm ribbon cannot. */
    /** a stem's share of the ambient: the sky term on a vertical strip is what
     * made the side plate a pale mint stalk instead of dan_low3's (95,105,1) */
    stemAmb: 0.4,
    /** rosette radius that hosts the stem bases, fraction of leaf length */
    stemRingFrac: 0.25,
    /** per-plant colour jitter, fraction (the clump must not be one clone) */
    colourJitter: 0.14
  },

  /** Wind bend (F1: the SAME windAt() field the blades wear; this is only the
   * plant's response). tipOffset = perMps x |wind| x stemHeight, radians-ish. */
  sway: {
    perMps: 0.1,
    rateRadPerS: 1.8,
    // per-plant RESPONSE spread (uPlantJit.xyz): bend strength 1+-half, sway
    // rate 1+-half, and the bend direction rotated +-half this many radians
    ampJit: 0.5,
    rateJit: 0.35,
    dirJitRad: 0.6,
    // stem height = species height x (1 +- half this), per plant (uPlantJit.w)
    stemHeightJit: 0.45
  },

  /* ---- the placement rule (world/scatter/dandelion.ts reads these) ---- */
  rule: {
    /** Meadow preference: the splat layers the plant tolerates. forest_floor
     * is 0 by RULE, not by luck. */
    densityByLayer: { grass_ground: 1, forest_floor: 0, dirt: 0.05, sand: 0 },
    /** canopy retreat: full meadow below forestFoot, gone at forestTop. The
     * forest_floor pose (veg_grove) sits at canopy ~0.7 -> 0 plants. */
    forestFoot: 0.3,
    forestTop: 0.5,
    /** slope ramp: full below rampDeg, gone at maxDeg */
    slopeRampDeg: 15,
    slopeMaxDeg: 25,
    /** share of surviving cells that host a clump at density 1 */
    clumpRate: 0.5,
    /** clump size, plants */
    clumpPlants: [3, 12],
    /** clump spread: plant offsets inside this radius (metres) */
    clumpRadiusM: 0.65,
    /** dry-field share: a dry field thins clumps like it thins the sward */
    dryThin: 0.6
  },

  /* ---- the far GROW window (no-pop rule: the plant shrinks to its seat, it
   * never dithers or switches off). The window is the LAST 8 m of the near layer
   * (docs/G10_FLOWERS.md), so the outer band dissolves instead of ending in a
   * ring, and the instance cap can only ever drop cells that are already shrunk. */
  fade: {
    /** full size to `farFootM`, shrinking to nothing at `farM` */
    farFootM: 14,
    farM: 22
  },

  /* ---- the look ---- */
  colour: {
    /* species colours (docs/C1V2_FLOWERS.md 2.1): LINEAR, measured on the render
     * `stem` feeds the stalk; the leaf value is in the note below. */
    dandRay: [0.91, 0.72, 0.0025], // sRGB ~(225,210,51) ref 22; the render measured
    dandCore: [0.79, 0.46, 0.0012], // (232,213,85): blue ambient x this B is the whole gap, so B drops 3x
    /* The head's light path multiplies linear albedo by about
     * (1.48, 1.39, 1.20) - blue attenuated most - so a NEUTRAL petal needs the
     * highest blue albedo. These numbers put the petal at ~#F6F3EE (near white,
     * crests at pure white) and the eye at a deep gold ~#BC860B (its own dome,
     * sun-side and rim shading ride above that). Re-measure after any head
     * lighting change. */
    daisyPetal: [0.62, 0.64, 0.70], // near-white; crests reach pure white
    /* The near mesh's disc, NEAR_HEAD_V1.discFarMean, sRGB (212,154,39) - was
     * [0.255,0.128,0.0011] = sRGB (138,100,2), a deep ORANGE-BROWN. The same-cam
     * A/B at the daisy row (default vs ?nhd=0, 4.5 m) put the mesh's disc at
     * (199,167,34); the old value is what made the cap change hue at the hand-off.
     * Read by uDaisyDisc in forb/daisy.glsl - the far card only. */
    daisyDisc: [0.6585, 0.3231, 0.0203],
    /* the grey-blue of a petal's shaded side: ridges, the collar beside the eye,
     * the root and any petal turned away. It must stay clearly blue of neutral or
     * the head reads as grey card. LINEAR sRGB (uDaisyPetalShade). */
    daisyPetalShade: [0.30, 0.36, 0.50],
    /* the umbels read GREY - brighter and creamier (sRGB ~(236,231,221)); the
     * frag also gives heads amb*1.2 fill. Ref 09's rays are WHITE with a
     * little cream, not tan: the R-B spread is the knob. */
    /* Round 5: the card now carries the SAME cream as the near mesh's light end
     * (forbNearHeadYarrow.petalLightCol 0.863,0.863,0.73 = sRGB 239,239,222, the
     * photo's own light end), so a head does not change colour when the mesh takes
     * over inside the band. Was [0.82,0.8,0.72] (ref 09's median, one shade warm). */
    yarrow: [0.863, 0.863, 0.73],
    /* (docs/G10_FLOWERS.md): a yarrow bunch is a cluster of tiny florets, cream
     * rays around a gold eye - the gold of that eye, LINEAR sRGB. Re-measure on
     * the plate after any head lighting change (same rule as the daisy rows). */
    yarrowGold: [0.5, 0.33, 0.015],
    /* value match (docs/C1V2_FLOWERS.md 2.5), measured on the render: the
     * rosette shades ~1.4x per unit of albedo luminance vs the sward beside
     * it (flat orientation + ambient beat the shaded blades; leaf/grass
     * 1.21-1.39 at the old value), so the leaf sits at ~0.69x lush to land
     * at 0.95-1.10x. LESS saturated than the blade (render G/R 1.4-1.5 vs
     * 1.25-1.28). Re-measure after any leaf lighting change. */
    leaf: [0.016, 0.066, 0.022],
    /** the head's vertex-side base colour: heads get their colour
     * from the FRAGMENT pattern (dandRay/dandCore/daisy/yarrow), so this
     * is the fallback vColour and the ?dandbg magenta base only. */
    head: [0.55, 0.28, 0.004],
    /* stem (scape): NOT the leaf green. dan_low3's scape is a yellow-green with
     * essentially NO blue - median sRGB (95,105,1) on the lit side of the stalk -
     * while the leaf green carried B = 0.05 (sRGB 97), which is what made our stem
     * read pale and washed next to the photo. Values are the photo median divided
     * by the ~0.8 the vertical strip keeps of its albedo (a ribbon standing up
     * catches little of the key; the ambient does the rest). Re-measure on the
     * side plate after any stem lighting change. */
    stem: [0.075, 0.095, 0.0004],
    /* round 9 item 2 (planner 01:56): the DANDELION scape only. The photo's stalk
     * runs (95,105,1) in shade to (131,122,31) lit - yellow-green, not brown - so
     * G and overall brightness go up and a little blue comes in. Daisy and yarrow
     * keep `stem` above, byte-identical; forb.vert picks this for species 0. */
    dandelionStem: [0.115, 0.13, 0.012],
    /** dry-field wilt share: a broadleaf wilts faster than a sward blade */
    dryMix: 0.5,
    /** the pom is a FLOWER - it does not wilt to straw with the dry field
     * the way the leaf does (fc8: the near poms sat in a dry patch and read
     * as grass). The head wears only this share of the wilt. */
    headDryMul: 0.25,
    /** back-lit glow at the leaf tip (grass: 0.35) */
    translucency: 0.3
  },

  /** AO at the rosette centre (the clump shadows itself) and root shade. */
  shade: { rootAo: 0.55, rootShade: 0.8, tipShade: 1.05 },

  /* ---- the HEAD card and its pattern ----
     Every shape and paint number of a head lives in `config/forbHeads.ts`
     (one concept per file, docs/CODE_RULES.md 1); nothing of the flower's form
     is a shader literal. Read it as `FORBS_V1.head.daisy.petalCount`. */
  head: FORB_HEADS_V1,

  /* ---- geometry budget (the gate: plants x trisPerPlant <= +300k) ---- */
  geometry: {
    /** bands per leaf: the leaf is a SMOOTH vertex envelope (the fragment
     * carves teeth/lobes/feathers by discard, docs/C1V2_FLOWERS.md 2.4); 6
     * bands keep the curl smooth inside it. */
    leafBands: 6,
    /** bands per stem ( 3 so the strip can CURVE, docs 2.4) */
    stemBands: 3,
    /** template maxima: the instance thins by collapsing parts, never by
     * re-rolling (the B2 identity rule). */
    maxLeaves: 10,
    maxStems: 3,
    /** Head cards per stem slot: a daisy/dandelion head is ONE flat card
     * (docs/C1V2_FLOWERS.md 2.1: petals are a fragment polar pattern + discard),
     * a YARROW is a corymb of `head.bunches.yarrow` bunch cards, so the template
     * carries the maximum and other species collapse the spare slots. */
    headQuads: 5,
    /** triangles of ONE plant at full form: 10 leaves x 6 bands x 2 +
     * 3 stems x 3 bands x 2 + 3 stems x 5 head cards x 2 = 168; the 300 k
     * forbSystem cap now seats 1785 plants instead of 2083 */
    trisPerPlant: 168
  }
} as const;

export type DandelionTuning = typeof FORBS_V1;
