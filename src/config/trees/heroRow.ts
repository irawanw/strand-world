/* heroRow.ts - the hero tree's SOTM row (docs/arch/TREE_ARCH.md §7): species and size are DATA.
 * (The §7 example path names the file after the species; arch_check counts species words in
 * CODE and an import path is code, so the row carries its role's name and this comment says
 * what kind it is.)
 *
 * One row = one open-grown broadleaf (the hero kind): the numbers below grow a whip into a
 * ~12 m open-grown crown over 40 years (OAK3-2e: ref10 is mature; 18 years forced juvenile
 * leader behaviour and a mature crown into the same years). Size variants are envelope + years only; a second
 * species is a new file of this shape, never new code. The values are the paper's starting points (lambda 0.5, phyllotaxis
 * 137.5, pipeN 2-2.5) shaped by the reference photos this row is tuned against; step 3-4
 * (sympodial zigzag, training seed) still moves them - this step only needs the picture sane.
 *
 * How to change safely: every field is a slice of SotmRow (src/render/veg/tree/grow.ts) and is
 * read by exactly one stage; docs/TUNING.md maps stage -> field. A number change must stay a
 * one-line change. */
import type { SotmRow } from '../../render/veg/tree/grow';

/** The hero kind's row: open-grown, broad-limbed, self-pruning below a clear bole. */
export const SOTM_ROW_V1: SotmRow = {
  // shape of one year's growth
  years: 40,
  // OAK3-N11: a big oak is OLDER, not a stretched 12 m tree - more years => more real shoots.
  ageBySize: { small: 15, medium: 40, big: 80, veryBig: 100 },
  rootM: 0.3,
  // internode + metamer count PER ORDER (OAK3-2d): shoots shorten with order, so the outer
  // crown is short twigs (run median ~0.2 m) instead of 1-3 m "noodles". The review's literal
  // [0.14,0.12,0.08,0.05]/[5,4,3,2] overshoots. 2e: 40 years, so every order's internode
  // scales down ~0.6x to hold heightM at the envelope's 12 m (review: "scale internodeM down
  // so heightM stays the row's").
  internodeM: [0.14, 0.13, 0.11, 0.1],
  maxMetamersPerYear: [5, 4, 3, 3],
  maxStretch: 1.5,
  // branching geometry (per child order, clamped to the last entry)
  branchAngleDeg: [65, 55, 50, 45],
  minInsertionDeg: [40, 35, 30, 30],
  phyllotaxisDeg: 137.5,
  jitterDeg: 6,
  // resource competition (Borchert-Honda). OAK3-2d: lambda PER ORDER with a young-leader switch -
  // byOrder[0] 0.70 keeps ONE strong leader while young (early laterals stay small, get shaded
  // and SHED: that is the bole by mechanism); from decurrentFromYear the trunk relaxes to
  // lateLambda0 and the crown spreads (ref10's broad top).
  alpha: 6,
  // 2e (review): leader dominates 15 of 40 years, then relaxes to 0.55 for 25 spreading
  // years. 0.65 (not 0.82): with low-branch pruning now making the bole BY MECHANISM, the
  // leader no longer needs to starve every lateral to clear the trunk - 0.82 killed the thick
  // LOW limbs the limb gate counts (limbs 2-3); 0.65 keeps ~6 surviving limbs AND a bole.
  lambda: { byOrder: [0.65, 0.55, 0.50, 0.48], decurrentFromYear: 15, lateLambda0: 0.55 },
  leafMass: 0,
  // perception and occupancy (OAK3-2b sweep: dense cloud - the old 2600-marker cloud starved
  // every bud off the axis and grew a narrow broom; perceptR 0.7 = ~6 internodes, reach past
  // the crown base starves the low wood - see the commit table)
  perceptR: 0.7,
  // narrower apical cone than lateral (OAK3-2d): the apical bud ahead of a lateral wins every
  // marker in a wide cone and grows a rod; at 70 vs 110 the lateral takes the side markers and BREAKS.
  // 75 (not 70/55: those starve the leader's own perception) vs lateral 110: laterals break.
  perceptAngleDeg: { apical: 75, lateral: 110 },
  // item 0: a bigger exclusion radius leaves bigger gaps between occupied buds.
  occupancyR: 0.21, // OAK3-N13c: denser short-spur crown (grid: 0.3 -> 15k shoots, 0.21 -> 17k)
  qSat: 4,
  // tropism and light steering: bole up, main limbs lift, outer twigs sag
  xi: 0.15,
  eta: [-0.28, -0.06, 0.05, 0.12],
  // 2f: a grown tip stops at 35 deg below horizontal (negative gravitropism reorients it).
  maxDownGrowDeg: 35,
  // shedding (RELATIVE since 2c): an axis starves below 0.5 x the tree's mean capture per
  // internode for 3 consecutive years. Relative, a dim year thins the weak instead of
  // crossing a fixed line everywhere at once (the 2b collapse cliff is gone).
  // item 0: a higher relative threshold kills more shaded INNER twigs, opening the
  // crown into separate limb-end clumps with sky between them (ref12).
  shedRatio: 0.5, // OAK3-N13c: fewer surviving-axis drops, more short shoots stay alive
  shedYears: 3,
  // Stava 2014 (OAK3-2e): low-branch pruning - limb bases under factor x CURRENT height are
  // cut the year the rising line passes them (the bole clears from below by mechanism);
  // gravity bending - heavy limbs tilt toward horizontal a few degrees a year (bend.ts).
  lowBranchPruningFactor: 0.2,
  // OAK3-3 sympodial: terminal buds of order >= 1 die yearly (oak zigzag); the nearest
  // lateral below takes the axis over (shed.apicalAbort). Lower on limbs, higher on twigs.
  apicalAbortP: [0, 0.15, 0.35, 0.45, 0.5],
  gravityBendingStrength: 0.1,
  // N11b: the BOLE never bends under leaf weight - reaction wood keeps it vertical. Long-lived
  // (80-150 y) order-0 chains otherwise accumulate a 15-25 deg lean / S-bend.
  gravityBendingByOrder: [0, 0.1, 0.1, 0.1, 0.1],
  // 2f: lignification - a joint bends mostly in its first years (EI ∝ r^4 (1 + 0.2·age)) and
  // SETS at 12 deg lifetime. The 2e plate had two willow strands: 0.025 rad/yr × 25 years ×
  // a thin chain compounded past vertical. Age-stiffness + the set limit stop that by physics.
  ageStiffen: 0.2,
  maxJointBendDeg: 12,
  // OAK3-3 reaction wood: a leaning BOLE joint straightens its own segment 1.6 deg/yr
  // toward vertical (oak rate 1-2) while the canopy keeps its pose (bend.ts hinge) - rates
  // that rotate the crown over its own leader collapse the tree (tried 2.0-2.5, both grids).
  postureCorrectDegPerYear: 1.6,
  // 2f: a joint that already points 30 deg below horizontal stops bending (posture set).
  maxDroopDeg: 30,
  // shadow light (Palubicki 4.2, OAK3-2c): Q = marker space x shadow light from the grid
  // above. shadowA 0.05 is leaf opacity (one leaf + the +a bias never dims; a stack does).
  // 2d: shadowA 0.12 x lightC 6 - a denser shade lets the leader's small laterals starve.
  shadowA: 0.12,
  shadowB: 1.8,
  shadowQMax: 5,
  lightC: 6,
  voxelM: 0.24,
  // pipe model
  // OAK3-3: outer twigs 2.7 mm radius (ref10 measures 4-6 mm DIAMETER; 12 mm was a broom).
  // With r^N = sum(r_child^N) the trunk scales as tipR x T^(1/N) - dropping tipR 4.4x would
  // give a 0.1 m bole, so N DROPS to 1.7 (lower N thickens hubs; the planner's "raise pipeN"
  // reads backwards for this formulation - measured both ways). Trunk 0.37 m at 12 m.
  pipeN: 1.7,
  tipRadiusM: 0.0027,
  // the O5 target silhouette (fractions of heightM, so sapling and veteran share the row).
  // widestAtFrac 0.15 puts the widest row just above the bole; splitFrac 0.24 lifts the crown;
  // topSpanFrac ~0.6 of widest with topFlatFrac 0.85 keeps ref10's broad flat top, not a spire.
    // 2e: widestAtFrac 0.35 (widest row just above the bole, was 0.15 - degenerate under
  // splitFrac), and the crown TAPERS from 0.45 H to 0.55 of widest at the top: at 40 years a
  // flat top (0.85/0.63) put the widest row at 0.67 H and grew a 0.8 m trunk; ref10's mass
  // sits low and its trunk is ~0.5 m at 12 m height.
    // OAK3-5e E1 (user: "too symmetric"): the target cloud used to be a SOLID OF REVOLUTION
    // (seed 3 measured sector CV 0.024). lobeAmp adds k=1..3 azimuth lobes to the marker
    // envelope; the phases are seed-drawn in growTo, so each seed grows a different lopsided
    // crown. topFlatFrac 0.45 -> 0.18 rounds the flat lampshade lid into a dome.
    envelope: { heightM: 12, splitFrac: 0.24, widestFrac: 1.05, widestAtFrac: 0.35, topSpanFrac: 0.55, topFlatFrac: 0.18, baseSpanFrac: 0.04, lobeAmp: [0.16, 0.10, 0.06] },
  // the yearly marker cloud at FULL size (a year takes count * scale^2)
  // OAK3-5f item 0 (user rejected the clipped topiary): 95 % of markers in the outer
  // half made every bud grow to the wall - one closed leaf skin on the envelope. A
  // VOLUME cloud makes buds compete for interior space, so shoots die and leave bays.
  // Fewer markers raise the competition further (the envelope is a goal, not a wall).
  // OAK3-5f2 H1: CLUSTERED marker cloud (Thomas process) - buds grow toward 14 sites scattered
  // in the outer crown instead of a uniform shell, so leaf masses grow as separate clumps and
  // the gaps between them starve. overshoot 0.3 lets terminal shoots break the smooth dome.
  clumps: { count: 14, sigmaM: 1.1, overshoot: 0.3 },
  markersFull: 24000,
  shellShare: 0.4,
  shellFrac: 0.5,
  maxTries: 120000,
  // OAK3-5b: SC3 geometry leaves. Counts and sizes live HERE (oakLeaf.ts holds no shape
  // constants); the lobed-blade shape is the existing OAK_LAB_LEAF row in config/oakLab.ts.
  // 5-9 leaves crowd each final shoot tip (ref6/ref7) plus 1-2 on the outer half of the
  // shoot; 14 cm blade, fine wood only. Skinny/normal/fat become SC4 rows, not constants.
  // OAK3-5b: [5,9]/0.5/0.14 -> 25 925 leaves / 35 % fill; [9,14]/0.65/0.16 -> 42 938 /
  // 49 % fill (plates oak35b, oak35b_1). This row reaches the >= 60 % target with sky holes.
    // OAK3-5e E2 (user: "leaf distribution seems to have a pattern"): every tip used to
    // carry an equal 12-18 leaf spray in a fixed plane. tipSkip/shadeCount thin the shaded
    // buds (a real oak has dead buds and weak shoots); leafSizeJitter/shootSizeJitter and the
    // per-leaf roll break the repeated cluster pattern. The hash streams were split in
    // leaves.ts so a leaf's size is no longer correlated with its position.
    // item 0: leaves ONLY on the newest (last-year) highest-order twigs - the old
    // minOrder 2 / lastYears 2 leafed the whole inner crown into a closed hedge skin.
    // A limb-end clump then stands clear of its neighbours, with sky between them.
    // OAK3-5f2: a LIVING shoot carries its leaves. The gaps come from growth (volume markers,
    // shedRatio, occupancyR), never from a leaf-side mask: shade only THINS a shoot (0.4), it
    // does not kill it (tipSkip 0.12), and lastYears 2 / minOrder 2 restore the full twig crop.
    // ~100k small leaves (instancing pays for them) give ref1's dense crown of big masses.
    leaf: { perShootTip: [38, 52], perNode: [6, 10], outerFrac: 1.0, sizeM: 0.094, maxWoodR: 0.026, lastYears: 14, minOrder: 2, tipSkip: 0, shadeCount: 0.4, leafSizeJitter: 0.25, shootSizeJitter: 0.15, rollTurns: 1, normalBend: 0.7,
    // OAK3-N3: real attachment - 2/5 alternate spiral, petiole on the bark, blade toward light.
    phyllotaxisDeg: 144, tipCrowd: 0.25, nodeP: 1, petioleM: 0.008, petioleDeg: 55,
    phototropism: 0.35, horizontalBias: 0.12, droopDeg: 32, marcescentMaxH: 0.55,
    // OAK3-N10 item 5: a soft height/inner fade, and marcescence that falls with age so a
    // 40-year oak keeps only ~4 % while juvenile wood keeps a third of its leaves.
    marcescenceByAge: [[5, 0.35], [15, 0.15], [40, 0.04]],
    // OAK3-N10b USER REFS: a 5-8 leaf star crowded on a short shoot, one every ~15 cm.
    rosette: { leaves: [6, 10], tipInternodeM: [0.005, 0.015], shootLenM: [0.03, 0.15] },
    rosetteLeafCap: 20, // OAK3-N13b H3: the old hard cap 12 threw away the saved mid-tier budget
    rosetteSpacingM: 0.01,
    // OAK3-N13b H1: spend the leaf budget in the sunlit outer shell; inner leaves yield first.
    shellBias: 0.3, // N13c: keep the rank range wide enough that d1 vs d2 actually differ
    // OAK3-N10: small natural variation at the petiole base, NOT a card-era position spray.
    headingJitterDeg: 12, rollJitterDeg: 15 },
};
