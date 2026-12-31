/* config/habitat/compositions/meadowSlope.ts - THE meadow slope composition
 * (docs/G13_HABITAT.md 3b, 5; the plot is HABITAT_LAB_V1.MEADOW_SLOPE).
 * Purpose: everything the reference meadows ask for, as data: six layers with
 * their habitat bands and co-location rules, the worn trail, the rock skirt and
 * the grass structure. This is the file H5 tunes until m1/m2/m3 read like
 * meadow1/2/3; nothing in src/world/habitat changes when it does.
 * Inputs: nothing.
 * Outputs: MEADOW_SLOPE_V1, one HabitatComposition.
 * Invariants: the forb layers' bands and drift numbers are the SHIPPED values
 * from config/flowerComposition.ts, on purpose - H1 is a refactor-shaped
 * addition, so the composition describes the ground the field already plants
 * (measured 10-31: dandelion 10.9 % cover, daisy 10.2 %, yarrow 3.4 % over a
 * 600 m square). H5 moves them; every move then gets a docs/TUNING.md row.
 * The ground-rule numbers come from the doc (trail 0.6-1.2 m, rock ring
 * 0.5-1.5 m and 3-5 sunk rocks, tufts 1-3 m, tone patchwork 5-20 m) and the
 * gains are the H2/H4 gates (>= 2x open ground), so the config states the
 * target it will be measured against.
 * How to change safely: run the composition test - it validates slot names,
 * band order, and that every number is finite. Do not add a rule the validator
 * does not know; add the validator line in the same commit. */
import { MEADOW_PLUME_LAYER } from './meadowSlopePlume';
import { MEADOW_POPPY_LAYER } from './meadowSlopePoppy';
import { MEADOW_ROCK_FEET } from './meadowSlopeRocks';
import type { HabitatComposition } from '../../../world/habitat/composition';

export const MEADOW_SLOPE_V1: HabitatComposition = {
  name: 'meadowSlope',
  /* the forb field's own warm bearing, unchanged, so the composition's `sun`
   * bands mean the same compass direction as the shipped species bands. */
  sunFacingRad: Math.PI / 2,
  layers: [
    {
      /* the sward is a layer like anything else: it has bands, a drift and a
       * patch field. H3 adds the tuft structure on top of these numbers. */
      slot: 'swardGrass',
      bands: {
        moisture: [0.15, 0.35, 0.95, 1],
        curvature: [-1, -0.4, 0.6, 1],
        slopeDeg: [0, 0, 28, 36]
      },
      driftLongM: 40,
      driftBandHM: 3,
      driftCover: 0.4,
      driftEdge: 0.12,
      patchM: 8,
      patchCover: 0.4,
      stragglerRate: 0.05,
      density: 1,
      clumpPlants: [1, 1],
      clumpSigmaM: 0
    },
    {
      /* the table's dandelion (docs/G13_HABITAT.md 5): ribbons on banks, the
       * DOWNHILL LIP of a trail, sunny convex ground. The shipped plant is the wet
       * hollow one this role replaces, so these bands are not a nudge - they are
       * the role. The wet-hollow `hollow` rule went with them: a layer cannot
       * describe a bank and a hollow in the same breath, and it had no index
       * anyway (bank/hollow still have none, so those two table roles stay
       * unmeasurable). */
      slot: 'dandelion',
      /* R1 (planner 23:57): the head TOP is SOLVED from the sward this cell grows
       * in - `habitatForbHeads` + config/habitat/forbHeads.ts - not from a
       * hand-picked multiplier. The user walked the preview and the heads sat IN the sward, so the band rose to 12-20 cm above the
       * blade top of THIS cell, and NO head is buried - hiddenFrac is 0, so every
       * head draws above the sward it grows in (the pale flat cards were these).
       * while the lab is closed, so the live field's forbs keep their own table. */
      headAboveM: [0.12, 0.2],
      hiddenFrac: 0,
      bands: {
        moisture: [0.15, 0.35, 0.9, 1],
        sun: [-0.35, -0.05, 1, 1],
        curvature: [0, 0.1, 1, 1],
        slopeDeg: [2, 6, 24, 32]
      },
      /* the LIP, not the path. The worn strip is bare dirt by H2, so a disc
       * centred on the trail spends its hottest ring on ground where the role
       * never grows - measured 0.78x, WORSE than open ground. `fromM` starts the
       * rule outside the 0.6-1.2 m strip and peaks at 1.45 m off its centreline. */
      colocate: [{ near: 'trail', fromM: 1.4, withinM: 2.2, gain: 4 }], /* F3: the strip is up to 1.2 m half-width, so 0.7 let heads stand ON the path (c1 ~900,460) */
      driftLongM: 25,
      driftBandHM: 1.5,
      driftCover: 0.44,
      driftEdge: 0.12,
      patchM: 5,
      patchCover: 0.48,
      stragglerRate: 0.015,
      density: 1,
      clumpPlants: [8, 20],
      clumpSigmaM: 0.4
    },
    {
      /* mid moisture, mid slope; `rockBonus: 1.5` in the forb config becomes a
       * co-location rule here, which is the same number with a name. */
      slot: 'daisy',
      /* R1 (planner 23:57): the head TOP is SOLVED from the sward this cell grows
       * in - `habitatForbHeads` + config/habitat/forbHeads.ts - not from a
       * hand-picked multiplier. The user walked the preview and the heads sat IN the sward, so the band rose to 12-20 cm above the
       * blade top of THIS cell, and NO head is buried - hiddenFrac is 0, so every
       * head draws above the sward it grows in (the pale flat cards were these).
       * while the lab is closed, so the live field's forbs keep their own table. */
      headAboveM: [0.12, 0.2],
      hiddenFrac: 0,
      bands: {
        moisture: [0.3, 0.45, 0.68, 0.85],
        sun: [-1, -1, 1, 1],
        curvature: [-0.5, -0.15, 0.35, 0.7],
        slopeDeg: [2, 6, 18, 26]
      },
      colocate: [{ near: 'rock', withinM: 2.6, gain: 2.5 }],
      driftLongM: 60,
      driftBandHM: 2.5,
      driftCover: 0.45,
      driftEdge: 0.1,
      patchM: 7,
      patchCover: 0.45,
      stragglerRate: 0.02,
      density: 1,
      clumpPlants: [8, 22],
      clumpSigmaM: 0.5
    },
    {
      /* drier, sun-facing, crest side; the shipped yarrow. */
      slot: 'yarrow',
      /* R1 (planner 23:57): the head TOP is SOLVED from the sward this cell grows
       * in - `habitatForbHeads` + config/habitat/forbHeads.ts - not from a
       * hand-picked multiplier. The user walked the preview and the heads sat IN the sward, so the band rose to 12-20 cm above the
       * blade top of THIS cell, and NO head is buried - hiddenFrac is 0, so every
       * head draws above the sward it grows in (the pale flat cards were these).
       * while the lab is closed, so the live field's forbs keep their own table. */
      headAboveM: [0.12, 0.2],
      hiddenFrac: 0,
      bands: {
        moisture: [0.15, 0.3, 0.55, 0.75],
        sun: [-0.5, 0, 1, 1],
        curvature: [-0.4, -0.05, 0.6, 1],
        slopeDeg: [2, 6, 22, 30]
      },
      /* the table's yarrow: just off the trail edge, on ground the path has
       * disturbed. `bank` waits for its index, same as the dandelion's hollow. */
      colocate: [
        { near: 'trail', withinM: 2.5, gain: 2.5 },
        { near: 'bank', withinM: 4, gain: 1.2 }
      ],
      driftLongM: 35,
      driftBandHM: 2,
      driftCover: 0.5,
      driftEdge: 0.08,
      patchM: 4,
      patchCover: 0.55,
      stragglerRate: 0.005,
      density: 1,
      clumpPlants: [3, 7],
      clumpSigmaM: 0.35
    },
    {
      /* the grey-green role (meadow2's mid-ground): dry, convex, warm-facing,
       * on ground the sward still covers. A2 replaces the model, not this row. */
      slot: 'fieldBush',
      bands: {
        /* Re-centred on what THIS square offers (hab_roles, 80 m, seed 7):
         * moisture 0.57-0.82, curvature -0.58..0.56 with a -0.06 median, slope
         * 12-19 deg, sun -0.27..0.32 with a -0.09 median. The old band wanted a
         * wet-but-not-too-wet, sunny (sun > 0.02), strongly convex slope of 8-26
         * deg: on this ground the product was 0 everywhere, so no drift could ever
         * show. The plateau now sits inside the measured range and the ramps fall
         * at its ends, so contrast - which is what a drift IS - survives. */
        moisture: [0.5, 0.6, 0.75, 0.82],
        sun: [-0.24, -0.14, 0.06, 0.22],
        curvature: [-0.18, -0.06, 0.24, 0.45],
        slopeDeg: [8, 12, 22, 30]
      },
      /* The shrub drift's thickness (docs/G13_HABITAT.md 5 H5c): on ground this
       * layer scores 1.0, one candidate in two becomes a shrub. The shipped rule's
       * meadow affinity is 0.65 and flora.test.ts pins the headroom (1.0 saturates
       * into a hedge), so this sits just under it: the drift is thinner than the
       * shipped shrub because it covers far less ground. */
      /* The cluster override triples the candidates one cell throws (maxPerCell 9
       * against the shipped 3), so the per-candidate chance comes DOWN by about
       * that ratio and the MEAN density the gate measures stays where it was. What
       * changes is the SHAPE: the same shrubs, in groups with open grass between. */
      plantRate: 0.95,
      /* The shipped shrub cluster field floors at 0.15 on this brow, which multiplies
       * the drift down to a sprinkle: the floor belongs to the DAMP ground the
       * shipped rule grows the shrub on, not to the shoulder this role names. 0.45
       * is the number that makes the brow a drift and leaves the cluster noise to
       * make its thin parts. */
            /* 0.45 left the inside of the drift thin: the cluster field is what makes a
       * drift DENSER than its edge, and its floor is what stops the thin parts
       * becoming nothing. 0.6 with the holes opened (patchCover 0.3) is the
       * contrast the review asked for - dense inside, empty outside. */
      clusterFloor: 0.8,
      /* The 20:50 review: "a few scattered SAPLINGS". Three numbers caused it - a
       * straggler rate that seeded lone bushes between the drifts, a drift cover
       * that let half the square qualify (so the drift was a sprinkle over
       * everything instead of a mass over some), and a clump of 2-6 plants at
       * 0.6 m sigma, which is a dot, not a bush. Now: no stragglers at all,
       * FEWER drifts (cover up), a bigger patch scale (longer ribbons, bigger
       * holes), and a clump of 5-12 plants at 0.75 m - a shrub-sized lump. */
      driftLongM: 46,
      driftBandHM: 3,
      driftCover: 0.62,
      driftEdge: 0.14,
      patchM: 9,
      patchCover: 0.3,
      stragglerRate: 0,
      density: 1,
      clumpPlants: [5, 12],
      clumpSigmaM: 0.75
    },
    {
      /* the meadow3 rock group: 3-5 boulders sunk into a convex shoulder. */
      slot: 'sunkRock',
      ...MEADOW_ROCK_FEET,
      bands: {
        /* Same correction for the rock ground: it asked for curvature >= 0.15
         * (about a sixth of the square) on 14-45 deg slopes (the square tops out at
         * 18.85) - a band nothing satisfies. Now: dry-to-mid ground, convex ground,
         * and the slope the square actually has. */
        moisture: [-1, -0.5, 0.72, 0.82],
        curvature: [0.04, 0.14, 0.5, 0.6],
        slopeDeg: [8, 12, 24, 34]
      },
      /* Until now this layer had NO plantRate, so the lab abstained and the rocks
       * you see are the shipped scatter's own doing - which is why no skirt reads:
       * the skirt is drawn around the composition's rocks, and the composition
       * placed none. Now it places them, in the GROUP the role table names: 2-4
       * boulders at 1.1 m, on rarer ground (cover 0.55) so they are groups and not
       * a field, with the cluster floor up so a group is a group. */
      plantRate: 0.14,
      clusterFloor: 0.5,
      driftLongM: 90,
      driftBandHM: 8,
      driftCover: 0.55,
      driftEdge: 0.2,
      patchM: 18,
      patchCover: 0.4,
      stragglerRate: 0,
      density: 1,
      clumpPlants: [2, 4],
      clumpSigmaM: 1.1
    },
    /* R4/CP2.7: poppy and plume, in sibling files - this one is at the line cap. */
    MEADOW_POPPY_LAYER, MEADOW_PLUME_LAYER // CP2.7: the plume drift, same sibling-file rule
  ],
  trail: {
    dirtSlot: 'trailDirt',
    pebbleSlot: 'trailPebble',
    /* the worn strip has to read as LIGHT WARM earth, not shadow: the review wants
     * sRGB (120,95,65) = linear 0.188/0.114/0.053, and the scan's own mean is
     * 0.073/0.042/0.022, so per channel that is 2.58 / 2.71 / 2.41. It lives here
     * and not in config/materials.ts because that row also paints every drainage
     * line in the live world, and a row tint is encoded once and used everywhere:
     * this one is a shader term, weighted by the trail edge. Shipped: 1.15/1.0/0.8. */
    dirtTint: [2.95, 2.9, 2.55],
    /* laid by tools/trail_path.mjs (bash tools/rf.sh trail): the CONTOUR through the plot centre, walked out to BOTH edges of the 40 m square and past
     * them, so the path crosses the whole plot corner to corner. Measured on the real ground: 51 m of path, level held to 0.00 m of slip. Inside the 40
     * m plot the worn core is 0.8 % of the ground with a 3.9 % worn margin - the H2 dirt-share gate (5-10 %) was measured on the old 10 m square, and a
     * 51 m line over 16x the ground is 1/16 of that share by arithmetic, not by a change in the path; the gate needs re-stating per plot size (open
     * question). The grass multiplier on the strip measures 0.677 against 1.000 off it: zero in the core, edgeShortFrac through the margin. */
    /* The contour the walk measured, wandered OFF itself (wanderM below), then
     * resampled through a Catmull-Rom spline by tools/trail_path.mjs --smooth 1:
     * a polyline drawn STRAIGHT between vertices every 4 m reads as a ruler, and
     * putting the vertices on the curve rounds the corners. Same 51.0 m of ground,
     * four crossings of the measured contour. */
    /* Laid by tools/trail_path.mjs --smooth 1 --segs 13: the contour walk, wandered
     * off itself (wanderM below), Chaikin-cut at every corner and resampled through a
     * Catmull-Rom spline, so no vertex turns more than 24 deg - a 4 m chord turning
     * 59 deg, as the first lay did, is a CORNER at 8 m of view. Split at the fork's
     * vertex, so the fork joins the trunk mid-length, not at its end. */
    path: [
      -1808.18, -4059.08, -1809.54, -4055.84, -1811.86, -4053.18,
      -1813.72, -4050.18, -1814.64, -4046.77, -1815.13, -4043.26,
      -1816.11, -4039.87, -1818.19, -4037.02, -1821.12, -4035.05
    ],
    wanderM: 2.5,
    wanderWavelengthM: 26,
    /* The walk order (TrailRules.chain): out along the side track, straight back
     * along its own ground, on up the trunk. Every end of the network FADES - the
     * trunk's downhill end through `fadeInM`, the fork's tip and the uphill end
     * through their `fadeOutM` - because a track never ends in a turn or a cut: the
     * first lay ended uphill in a 59 deg turn and an abrupt stop, which read as a
     * stub hooked out of the sward. Laid with tools/trail_path.mjs --fork-at 8
     * --fork-deg 26 --fork-bend 22 --fork-side -1. */
    fadeInM: 5,
    chain: [
      {
        path: [
          -1821.12, -4035.05, -1819.43, -4037.77, -1816.85, -4039.66,
          -1813.75, -4040.44, -1810.58, -4040, -1810.3, -4039.3
        ],
        fadeOutM: 4
      },
      {
        /* R3d: the way back runs past the end and back 0.7 m aside - a hook, not a fold.
         * P3k item 3: the link starts on the vertex where the side track has already FADED
         * out, so its own start cap was the only thing drawing dirt there - a round disc at
         * the turnaround, the blob at the boulder. It now runs in over the same 4 m. */
        fadeInM: 8,
        path: [
          -1810.3, -4039.3, -1811.2, -4040.1, -1813.75, -4040.44,
          -1816.85, -4039.66, -1819.43, -4037.77, -1821.12, -4035.05
        ]
      },
      {
        /* Runs on past the old end, so the strip crosses the m2 frame instead of
         * dying beside the rock: the fade is the LAST 2.5 m, not the last 8. */
        path: [
          -1821.12, -4035.05, -1824.17, -4033.26, -1826.78, -4030.88,
          -1828.24, -4027.69, -1828.29, -4024.15, -1827.64, -4020.67,
          -1827.4, -4016.8, -1828.9, -4013.2, -1831.2, -4010.1
        ],
        fadeOutM: 2.5
      }
    ],
    /* The strip narrows to 0.6 m and opens to 1.8 m ALONG its length: the half
     * width is the mean plus a quarter of the range times a sine over `widthWaveM`
     * metres of arc (`trailShapeOf`), so it spans exactly that range and never
     * passes `trailReachM`. The table goes to the shader as `uTrailHalfAB` AND to
     * the scatter, so dirt and sward pinch together; `wobbleM` is a multiplicative
     * ragged edge on top, so a segment tapered to nothing stays nothing. */
    widthMinM: 1.08,
    widthMaxM: 1.32,
    widthWaveM: 22,
    wobbleM: 0.2,
    /* F0: the wobble noise cell. Per-SAMPLE rng is white noise - the edge stepped
     * by the whole wobble a centimetre apart, so the fork could never join. */
    wobbleCellM: 8,
    coreGrassZero: true,
    coreKillFrac: 0.5, forbKillMarginM: 1,
    edgeWidthM: 0.55,
    edgeShortFrac: 0.35,
    /* the H2 gate: the trail EDGE carries short sward plus forbs, so the worn
     * margin has to be denser than the open ground beside it. */
    forbEdgeGain: 1.6
  },
  rockSkirt: {
    rockSlot: 'sunkRock',
    /* Widened and strengthened at the 20:50 review: at 0.8-2.5 m with a 0.35 raise
     * the ring is inside the rock's own contact shadow and nothing reads. The ring
     * is where the sward stands tallest and the flowers peak, so it goes to 3.2 m
     * with the raise past half. The H4 gate (flowers in the ring >= 2x open) has
     * to be re-measured on THIS plot after this: tools/hab_skirt.mjs. */
    ringMinM: 0.6,
    ringMaxM: 3.2,
    grassRaiseFrac: 0.55,
    /* The H4 gate is "flowers within the ring at >= 2x the open ground", and the
     * ring is feathered, so the PEAK has to overshoot for the ring MEAN to clear
     * 2x. Measured on the rockBench plot with tools/hab_skirt.mjs (5 rocks, 26 of
     * 100 one-metre cells in the ring, density-weighted mean weight 0.502): gain 2
     * lands the ring mean at 1.54x - a fail - and 3 lands it at 2.05x. */
    flowerGain: 4,
    soilDarken: 0
  },
  grass: {
    grassSlot: 'swardGrass',
    tuftMinM: 1,
    tuftMaxM: 3,
    /* Knee-high, and in the LAB only: habitatGrass() hands back the shipped
     * GRASS_V1 itself when nothing is armed, so the live sward keeps 0.7/1.3.
     * The blade bake is 0.25-0.75 m, clumpHeight multiplies by up to 1.5 and the
     * moist ground by this fraction, so the old 1.3 put the tallest blade at
     * 1.46 m against a measured canopy of ~1.2 m - which closed over the worn
     * strip and every band the composition lays down. 0.45 makes the tallest
     * 0.75 x 1.5 x 0.45 = 0.51 m, a knee, median near 0.2 m: the
     * ground shows. R1 asked for lower FLOWERS, not taller grass: it stays. */
    heightDryFrac: 0.25,
    heightMoistFrac: 0.45,
    dryTipFrac: 0.25,
    /* 12 m: inside the 5-20 m tone patchwork the refs show, and long enough
     * that the 10 m plot still catches at least one light/dark boundary. */
    tonePatchM: 12,
    /* USER DECISION 21:58 (1): KEEP the current colour - no straw palette. The
     * straw pull is off; the patch SHAPE stays so a future tone experiment still
     * has its lattice, and with the straw fraction at 0 it draws nothing. */
    toneStrawFrac: 0,
    /* F2 (planner 06:51): the tuft is a ROUND clump. The cell is square and the pull
     * only shrinks it, so u2 read as a checkerboard; round=1 maps each concentric square onto its inscribed disk, lobes break the
     * coin edge, a 6 m fbm field - not a per-cell coin flip - names the bare cells,
     * and the base carpet lifts to cover the ground between them. R-F2h (user 08:47 "make it more seamless"): the 0.28 cut opened a third of the plot to bare blotchy ground, so 0.12. */
    clumpRound: 1,
    clumpLobes: [0.16, 5],
    clumpEmptyFieldM: 6,
    clumpEmptyCut: 0,
    carpetHeightUp: 2.2
  },
  /* the composition's opinion about the grass, applied through
   * applyGrassOverride() to a COPY. The live GRASS_V1 keeps these numbers as
   * its own values - the field is byte-identical while the lab runs this set. */
  /* Keys the bridge actually routes (config/habitat/grassBridge.ts): the
   * meadow's straw split and the tuft blade radius. `patchM` is deliberately
   absent - the patch grid is an atlas/cost decision the renderer builds from
   * GRASS_V1 itself, not a habitat question. */
  groundSoften: { softenK: 0.85, bladeShade: 0.72 },
  grassLook: { crease: 1, spread: 1, back: 1, vein: 1, kink: 1, hair: 1 }, /* docs/R1_GRASS.md R1a */
  grassOverride: {
    strawShare: [0.18, 0.4], /* R-F2h: GRASS_V1's own pair - the floor IS the blade mean */
    tuftBladeR: 0.045
  }
};
