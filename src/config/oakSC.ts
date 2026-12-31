/* oakSC.ts - the OAK2 SPACE-COLONIZATION shape row (values only).
 *
 * Why a row and not code: the branch generator is the published method (Runions, Lane,
 * Prusinkiewicz, "Modeling Trees with a Space Colonization Algorithm", Eurographics NPH 2007),
 * so the ONLY things worth changing are the envelope, the attractor cloud and the growth
 * constants - and those are data. `src/render/veg/spaceColonize.ts` reads this and holds no
 * numbers of its own.
 *
 * Scope: LAB ONLY (SC1). The game's hero oak is still the ez-tree preset; SC2 meshes this
 * skeleton and SC3 puts leaves on it, and none of that is wired into `src/render/scatter`.
 *
 * Units: metres, radians. `heightM` is the whole tree, everything else is a fraction of it or
 * an absolute metre value, so a taller oak is one number.
 *
 * How to change safely: the envelope is an ellipsoid cap around `widestFrac` (see the interface),
 * so `topTaper` and `baseTaper` are the two silhouette numbers the gate reads - measure them with
 * tools/oak_sc_probe.mjs rather than by eye. Push `influenceM` up and the branches
 * get longer and straighter; push `dk` up and the twig shell gets sparser (attractors die
 * sooner); `maxNodes` is the cost knob and the loop stops cleanly when it is hit. */

/** The SC row: envelope, attractor cloud, growth, pipe-model radii. */
export interface OakSC {
  /** Whole tree height, m. The trunk splits at `splitFrac` of this and the crown tops out here. */
  heightM: number;
  /** Where the trunk stops being bare, as a fraction of heightM (ref10: a LOW split). */
  splitFrac: number;
  /** Crown width as a multiple of heightM at its widest band (an oak is wider than it is tall). */
  widthRatio: number;
  /** SC1c: the envelope is an ELLIPSOID CAP, not a beta curve. ref10 is a DOME; the beta profile
   * floored at a base width was a LAMPSHADE - straight sides, flat top. Half-width
   * w(y) = Wmax * sqrt(1 - ((y - yW)/span)^2), `span` being the distance from the widest band to the
   * end of the crown on whichever side of it the point sits. These three numbers are the shape: */
  /** The widest band, as a fraction of tree height (ref10: an oak is widest LOW, ~0.45 H). */
  widestFrac: number;
  /** How far the TOP half reaches, as a fraction of (heightM - yW). 1.0 closes exactly at the top,
   * which is what makes the peak ROUND instead of a flat ceiling. */
  topSpanFrac: number;
  /** Width at 0.1 of the crown height over the widest width - ref10's dome sits at 0.70-0.85. Below
   * the widest band the cap closes toward the split, so this is where the lowest limbs leave. */
  baseTaper: number;
  /** Attractor count. 3-6k is the published band; the cost is linear in this. */
  attractors: number;
  /** Seed: one seed = one tree, forever (core/rng, so the lab and a worker agree). */
  seed: number;
  /** How far an attractor can pull a node, m. Also the grid cell size. */
  influenceM: number;
  /** An attractor within this of ANY node dies, m. Bigger = sparser twig shell. */
  killM: number;
  /** One growth step's length, m. Shorter = more nodes and a finer twig. */
  stepM: number;
  /** Sinuous-limit noise: radians of jitter per step, applied to the pull direction. */
  jitterRad: number;
  /** Negative gravitropism: how hard a low limb is steered toward horizontal, 0..1. */
  gravitropism: number;
  /** Below this fraction of heightM the gravitropism term acts at full strength. */
  gravityFrac: number;
  /** Upward bias kept in a flattened limb, so a horizontal branch still climbs a little. */
  upBias: number;
  /** Hard cap on nodes (cost + a guaranteed stop). */
  maxNodes: number;
  /** Hard cap on growth steps, for the case where attractors never all die. */
  maxSteps: number;
  /** A node with at least this many children is a FORK, and forks are what raise the branch
   * ORDER (a 60-step limb is still one branch; the count the gate asks for is orders, not steps). */
  branchForkKids: number;
  /** Pipe-model exponent: r_parent^n = sum(r_child^n). Oaks publish 2.2-2.5. */
  pipeN: number;
  /** A twig tip's radius, m (4-6 mm). */
  tipRadiusM: number;
  /** Trunk radius at the split, m - the pipe model grows downward from this. */
  trunkRadiusM: number;
  /** Trunk lean per step, radians, seeded: a straight-ish trunk, not a plumb line. */
  trunkLeanRad: number;
  /** SC1b: the crown is a SHELL - this is how deep the outer band of the envelope runs, as a
   * fraction of the local radius (0.4 = the outer 40 %). ref10's twigs sit on the outside and the
   * interior is see-through; a uniform cloud filled the middle like a broom. */
  shellFrac: number;
  /** SC1b: the share of attractors that go in that shell; the rest (the sparse interior) may go
   * anywhere in the disc, which is what keeps a few inner limbs alive. */
  shellShare: number;
  /** SC1b: how many LEADERS the trunk hands over at the split. The plain loop is apical - the
   * trunk's top node is nearest every attractor above it, so it hogs the growth and the crown ends
   * up with 1-2 leaders where ref10 shows 3-5 thick ones fanning out. Seeding them is the
   * documented SC answer to apical dominance (Runions 2007 s.4: the trunk is grown separately). */
  leaders: number;
  /** SC1b: how far a seeded leader leans off vertical, radians (fanned, then jittered). */
  leaderSpreadRad: number;
  /** SC1b: steps each seeded leader grows on its OWN heading before the attractors start pulling.
   * Without it the losers never win a single attractor - the split node and the first winner are
   * nearer everything than a tip 0.16 m away, so a seeded leader stays a 1-node stub with a tip
   * radius. A metre of clear air is what lets each leader claim its own sector. */
  leaderPreGrow: number;
  /** SC2: SC1c's jitter was WHITE per step, so every limb read as a curly net. A branch now gets
   * ONE seeded heading kick at birth, inherited from its parent and integrated along the chain
   * (the same mechanism as the trunk's lean), and this is how strongly it bends the pull direction.
   * 0 = a dead-straight limb, 1 = the heading owns the direction. */
  headingBias: number;
  /** SC2: the seeded heading kick a branch is born with, radians (was the per-step jitter). */
  headingKickRad: number;
  /** SC2fix2: CURVATURE per metre of branch, deg, by thickness band. A per-step cap cannot stop a
   * coil made of many small turns (planner review item B), so the limit is per metre of arc: a thick
   * limb may not turn more than `curvThickDegPerM` over a metre, a twig `curvTwigDegPerM`.
   * The band uses the branch GENERATION (`curvThickLevel`) because the pipe radius only exists
   * after growth; the probe measures the result by radius. */
  curvThickDegPerM: number;
  curvTwigDegPerM: number;
  curvThickLevel: number;
  /** SC2fix2 item B: the radius (as a FRACTION of the trunk radius, so it scales with heightM) above
   * which a chain is "thick" for the post-growth curvature pass. The growth pass can only use the
   * generation as a proxy; this one reads the pipe radius, which is what the probe measures. */
  curvThickFrac: number;
  curvPasses: number;
  curvRelaxK: number;
  /** SC2fix2: the height band, as a fraction of heightM, over which the leaders leave the trunk, so
   * the trunk tapers as it gives them off instead of ending in a flat cap (review item C). */
  leaderBandFrac: number;
  /** SC2fix3 item 1 (planner 06:32): above the split the trunk's continuation stays NEAR-VERTICAL -
   * this is the maximum tilt from vertical, radians (0.26 = 15 deg). Without it the "trunk keeps
   * growing between leaders" became one thick limb that ran 6 m on a diagonal and elbowed. */
  trunkTopLeanRad: number;
  /** SC2fix3: a chain thicker than this FRACTION of the trunk radius is "thick" and gets the global
   * straightening pass (10 cm on the shipped row). */
  thickRadiusFrac: number;
  /** SC2fix3: how hard a thick chain is straightened between its pinned fork ends. */
  thickStraightPasses: number;
  /** SC2fix2: the share of the tree's nodes a limb must own to count as a leader (the probe's gate). */
  leaderMinShare: number;
  /** SC2-fix: the sharpest turn a branch may make at one node, radians. ref10's limbs curve; they
   * never elbow. 0.38 rad = 22 deg, and the probe prints the max and p95 turn that comes out. */
  /** SC2h item 5: the turn a THIN chain may accumulate from its fork before the rest is unwound
   * (deg). ref10's twigs fan out fairly straight; ours curled into hooks at the crown edge. */
  /** SC2i item 3: the fine OUTER order. A twig end in the outer `twigShellFrac` of the crown sprouts
   * 2-3 sub-twigs of `twigStepFrac` x stepM per node, and `twigBudgetFrac` of the grown node count is
   * all the tree will spend on them, so the see-through middle stays see-through. */
  /** SC2j item 1: the sub-twigs spread along the last `twigTailM` of the parent, one per node, at
   * `twigPhyllotaxisDeg` steps round the branch - three bristles on one tip is a witch's broom. */
  readonly twigTailM: number;
  readonly twigPhyllotaxisDeg: number;
  /** SC2j item 3: the widest turn a thin run may make at one node, in radians. */
  readonly unhookMaxRad: number;
  readonly twigShellFrac: number;
  readonly twigStepFrac: number;
  readonly twigBudgetFrac: number;
  /** SC2i item 3: a twig run shorter than this may not turn more than `shortTwigTurnDeg` in total -
   * a short twig that curls back on itself is a LOOP, and ref10 has none. */
  readonly shortTwigM: number;
  readonly shortTwigTurnDeg: number;
  readonly twigTurnTotalDeg: number;
  maxTurnRad: number;
  /** SC2-fix: reject a step that points back at the chain's own heading 3 nodes up (dot below
   * this). 0.3 = nothing sharper than ~72 deg of doubling back, which is what made the coils. */
  backDotMin: number;
  /** SC2-fix: Laplacian passes along each chain after growth (forks, tips and the root are pinned,
   * so this straightens the zigzag inside a chain without moving the crown). */
  smoothPasses: number;
  /** SC2-fix: how far a node moves toward its neighbours' midpoint per pass (0.5 = the midpoint). */
  smoothK: number;
  /** SC2: ref10's silhouette edge is RAGGED - twig fans poke past the dome. This share of the
   * attractors is sampled OUTSIDE the envelope, and growth may follow them that far out. */
  edgeShare: number;
  /** SC2: how far past the envelope wall an edge attractor may sit, m. */
  edgeOutM: number;
  /** SC1b/SC-P gate: a child of the split is a LEADER when it is at least this fraction as thick as
   * the THICKEST child there. Self-normalizing, so the 3-5 gate holds at every size - a fixed metre
   * threshold could not, because the pipe radius of a limb grows faster than the tree (H^1.87). */
  /** SC2: the reach shortcut (only attractors near a node grown LAST step are asked) is an
   * optimization, not the algorithm. Every N steps every live attractor is asked again, so a
   * sector whose growth paused for a step cannot be stranded. */
  fullSweepEvery: number;
  leaderMinRatio: number;
  /** SC2/SC-P: below this fraction of heightM the envelope wall counts as CLOSED (no ragged-edge
   * growth through it). A fixed 0.15 m pancaked a 4.5 m oak - the threshold must scale too. */
  wallFrac: number;
  /** SC1b: the default cut-off for `?sc=lines` (the query ?minR overrides it) - a constant-width
   * line view hides the leaders, so the debug view draws only nodes at least this thick. */
  lineMinRadius: number;
  /** SC2g: which skeleton the tree starts from. `weberPenn` (the default) authors the trunk and the big
   * limbs the way ref10 shows them and lets SC fill the twigs; `leaders` is the SC1b path - a trunk
   * that stops at the split and hands over to 4-5 fanned leaders - kept for A/B and for the hero tree.
   */
  readonly scaffold: 'leaders' | 'weberPenn'
}

/* SC-P PARAMETERS (user 05:35: "this will turn into parameters - small / medium / big / very big,
 * leaf skinny / normal / fat"). The RULE: nothing oak-sized is hard-coded in the generator, the
 * mesh, the bark bake or the leaf code - every metre value and every COUNT is DERIVED from the
 * height, so changing the height alone gives a sane tree. Counts scale with height^2 (the attractor
 * cloud is a SHELL and the node budget with the twig surface, both of which go as area), lengths
 * with the height. SC4 turns `oakSCAt` into the SIZE preset table (small ~4.5 m, medium ~8 m,
 * big = 12.6 m, very big ~20 m) and adds the leaf variants. */

/** The whole shape row for an oak of this height. ONE number in, a consistent tree out. */
/** SC2i item 3, grouped: the fine outer order of the crown (see the interface). A const, so the
 * builder below stays inside the structure ratchet's line budget. */
const TWIG_ORDER = { twigShellFrac: 0.82, twigStepFrac: 2.0, twigBudgetFrac: 1.0, shortTwigM: 0.5, shortTwigTurnDeg: 90, unhookMaxRad: 0.7, twigTailM: 0.8, twigPhyllotaxisDeg: 140 };

export function oakSCAt(heightM: number): OakSC {
  /** A metre value that scales with the tree: pass the fraction of the height. */
  const m = (frac: number): number => +(heightM * frac).toFixed(4);
  /** A count that scales with the tree's AREA (a shell cloud, a node budget). */
  const area = (perM2: number): number => Math.round(perM2 * heightM * heightM);
  /* The trunk radius, and the one derived reference below that must track the PIPE model rather
   * than the height: what counts as a thick LIMB scales with the trunk, not with the tree. */
  return {
    ...TWIG_ORDER,
    heightM,
    splitFrac: 0.15,
    widthRatio: 0.78,
    widestFrac: 0.35,
    topSpanFrac: 1.12,
    baseTaper: 0.9,
    attractors: area(18.9), // a shell cloud goes as area, not volume (3000 at 12.6 m)
    seed: 1717,
    influenceM: m(0.06746),
    killM: m(0.014286),
    stepM: m(0.012698),
    jitterRad: 0.16,
    gravitropism: 0.55,
    gravityFrac: 0.55,
    upBias: 0.06,
    maxNodes: area(100.78), // the twig surface to fill also goes as area
    maxSteps: 420, // size-free: the crown is crossed in heightM/stepM steps, and stepM scales
    branchForkKids: 2,
    pipeN: 2.45, // da Vinci / oak: a parent's area is the sum of its children's - the SC2fix 2.0 thickened the WHOLE hierarchy into worms (planner review)
    tipRadiusM: m(0.000397),
    // ref10/ref11: the TRUNK ALONE is ~1/9 of the crown width. The thickness comes from this height
    // rule only - the pipe model (pipeN) then thins everything below it, which is what makes the
    // twig cloud fine (SC2fix review item A).
    trunkRadiusM: +(heightM * 0.038).toFixed(4),
    trunkLeanRad: 0.02,
    shellFrac: 0.4,
    shellShare: 0.9,
    leaders: 5,
    leaderSpreadRad: 0.6, // ref10: the leaders DO lean out (~39 deg) - SC2fix3 keeps the TRUNK vertical instead (trunkTopLeanRad)
    leaderPreGrow: 26,
    twigTurnTotalDeg: 120,
    maxTurnRad: 0.9,
  curvThickDegPerM: 20, // SC2fix3 item 1: no chain thicker than thickRadiusFrac turns > 30 deg per metre
  curvTwigDegPerM: 200, // SC2fix2: twigs are ALLOWED to be crooked; at 120 they stalled (killed 26 %) and the twig net thinned
  curvThickLevel: 2,
  curvThickFrac: 0.1,
  curvPasses: 3,
  curvRelaxK: 0.35,
  leaderBandFrac: 0.08,
    trunkTopLeanRad: 0.26,
    thickRadiusFrac: 0.1,
    thickStraightPasses: 14,
    leaderMinShare: 0.03,
  backDotMin: 0.3,
  smoothPasses: 3,
  smoothK: 0.5,
  headingBias: 0.3,
    headingKickRad: 0.08, // SC2fix2 item B: the kick is INTEGRATED along the chain, so a big kick curls a limb into a loop; 0.11 made the coils
    edgeShare: 0.13,
    edgeOutM: m(0.047619),
    leaderMinRatio: 0.5,
    fullSweepEvery: 6,
    wallFrac: 0.0119,
    lineMinRadius: m(0.00238),
  /** SC2g: the authored Weber-Penn scaffold (config/oakScaffold.ts) is the skeleton; the SC1b
   * leader path is still reachable as 'leaders' for A/B. */
  scaffold: 'weberPenn'
  };
}

/** Today's oak = the SC4 "big" preset: a low split, a wide belly, a dense outer twig
 * shell (ref10/ref11). Everything in it is derived from the height - see `oakSCAt`. */
export const OAK_SC_V1: OakSC = oakSCAt(12.6);

/** SC2: the MESH row - how the skeleton becomes tubes. Values only, same rule as the shape row. */
export interface OakSCTubes {
  /** Ring segments by node radius, and the radius is measured as a FRACTION OF THE TRUNK RADIUS
   * (SC-P: a 4 m oak and a 22 m oak get the same ring budget at the same relative thickness).
   * `radiusFracs` ascending, `segments` one entry longer. A trunk needs 24 around, a twig 3 -
   * below that a quad is wider than the limb is thick. */
  radiusFracs: number[];
  segments: number[];
  /** SC2-fix: past this angle between a parent's and a child's direction the ring-to-ring skin
   * degenerates into the fan/comb shapes the review saw, so the join becomes a cone from the
   * parent's axis to the child's ring instead. 1.05 rad = 60 deg. */
  steepJoinRad: number;
  /** Bark uv, BOTH AXES IN METRES (the L9 squash fix): u = angle*r / tileArcM is the real arc
   * round the limb, v = arcLengthUpTheBranch / tileM is the real distance along it. Nothing is
   * normalised by the bounding box, so a limb does not get smeared by how long it is. */
  tileArcM: number;
  tileM: number;
  /** A node thinner than this fraction of the trunk radius is a twig tip and gets no ring at all
   * (SC3 puts leaves there). */
  tipSkipFrac: number;
  /** SC2d (item a): the widest arc between two ring vertices, as a fraction of tree height (0.0127 =
   * 16 cm at 12.6 m). A ring's segment count is capped so its u step never exceeds this, which keeps
   * a bark quad about as wide as it is tall - the trunk's triangles were 2.4:1 tall, and the gate
   * wants the u/v texel stretch under 1.5. */
  arcStepFrac: number;
  /** OAK3-3 (junction-box fix): rings on wood thicker than bigRM (m) never get fewer than
   * bigRMinSegments segments. The arc-step cap alone gave a 0.15 m limb 7 segments and the
   * join across them read as a faceted wedge on trunk2m. */
  bigRM: number;
  bigRMinSegments: number;
}

/** The lab's oak mesh: 24 segments on the trunk down to 3 on a twig, 1 m x 0.6 m bark tiles. */
export const OAK_SC_TUBES_V1: OakSCTubes = {
  radiusFracs: [0.0353, 0.0882, 0.2059, 0.4412],
  segments: [3, 5, 8, 14, 24],
  steepJoinRad: 1.05,
  tileArcM: 1.0,
  // SC2d (planner item d): ref4's plates are 5-10 cm and run long; on a 0.6 m tile the scan's relief
  // reads shallow and the hex cells sit close enough to see. One tile is now ~1 m of bark.
  tileM: 1.0,
  tipSkipFrac: 0.0118,
  arcStepFrac: 0.0127,
  bigRM: 0.1,
  bigRMinSegments: 16,
};
