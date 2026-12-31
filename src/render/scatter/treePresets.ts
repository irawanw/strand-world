/* treePresets.ts (V1b) - the six tree SHAPES, as data plus the ez-tree mapping.
 * Purpose: the presets are the only source of the generated shape (the wind law,
 * the impostor frame and the scatter gates all read the generated bounding box,
 * never a number here), and `applyPreset` is the one place that knows ez-tree's
 * 1.1 option API. Split out of treeAssets.ts so the asset builder reads as build
 * stages and the shape tuning reads as a table.
 * Inputs: none - pure data plus a pure mapping onto ez-tree's live option block.
 * Outputs: `PRESETS` (species-major, TREE_SPECIES order - treeSystem checks it)
 * and `applyPreset(options, preset, enums)`.
 * Invariants:
 * - Determinism: ez-tree's RNG is seeded from `preset.seed`, so the same preset
 *   grows the same tree in every shot (AGENTS.md).
 * - The species order of PRESETS is TREE_SPECIES order with two variants per
 *   species; the model index in cellStream depends on it.
 * How to change safely: after editing a preset, re-measure the generated box
 * (tools/wip/run_tree_sandbox.mjs) and fix the comment - the comments ARE the
 * acceptance numbers. */
import type { Tree as EzTree } from '@dgreenheck/ez-tree';
import type { TreeSpecies } from '../../config/scatterKinds';

/** One tree shape: an ez-tree parameter block plus the two colours the renderer
 * cannot get from anywhere else (its bark is flat, and the bake must agree with
 * the runtime shader, so both read this one number). */
export interface TreePreset {
  name: string;
  /** ez-tree's own seed: the shape is deterministic in it, so two variants of one
   * species differ by this number and nothing else. */
  seed: number;
  species: TreeSpecies;
  /* No `levels` field on purpose: ez-tree 1.1 only survives THREE branch levels.
   * `applyPreset` sets it, with the defect it is working around. */
  /** Metres per branch level. The tree's height is roughly their sum: ez-tree
   * grows level N+1 from the tip of level N. */
  length: readonly [number, number, number, number];
  /** Metres, per branch level. */
  radius: readonly [number, number, number, number];
  /** Branches per level (ez-tree 1.1 caps `children` at level 2). */
  children: readonly [number, number, number];
  /** Outward angle (deg from the parent's axis) and attachment height (fraction of
   * the parent) per child level. */
  angle: readonly [number, number, number];
  start: readonly [number, number, number];
  leaves: number;
  leafSize: number;
  /** Linear bark colour: the flat twig/trunk albedo, shared by the mesh shader and
   * the bake so the two can never disagree about it. */
  bark: readonly [number, number, number];
}

/* Which of ez-tree's four sprites a species wears. The library ships ash, aspen,
 * pine and oak, and their OWN mean RGB (measured from the embedded PNGs, opaque
 * pixels only) is ash (85,120,49), aspen (195,150,55), pine (95,125,54), oak
 * (89,111,41): `aspen` is an AUTUMN leaf, and drawing a birch with it is what made
 * every tree read brown in the 10-31 grove shots. Ash's small oval green leaf is
 * the closest of the four to a birch's. The values are ez-tree's own enum keys
 * (`LeafEnum` below), so `applyPreset` and this table cannot drift apart. */
const LEAF_SPRITE: Record<TreeSpecies, keyof LeafEnum> = {
  birch: 'Ash',
  pine: 'Pine',
  broadleaf: 'Oak'
};

/* Three species, two shapes each. Sizes are the PRESET's, in metres: a birch is a
 * slender 8-9 m crown on a 4 m stem, a pine a 15 m cone, a broadleaf a 10 m oak
 * that starts branching low (PLAN V1b "birch moist valleys, pine higher/drier,
 * broadleaf low and sheltered" - the SHAPE follows the same story as the gates).
 * `leaves` is cards per branch and `leafSize` the CARD edge in metres: at the
 * single-leaf scale the first six presets used (0.16 m, 3 cards) a 9 m tree grew
 * ~90 cards and read as a bare stick - 0.48 % of the frame at 14 m, against 1.5 %
 * for the cluster scale below (tools/wip/tree_sandbox.html measures both). A card
 * is a cluster of leaves, which is how game foliage is built; the sprite's own
 * leaf detail is what makes it read as leaves at 5 m and as a crown at 60 m.
 * Trunk radii are the same story: a 9 m birch is ~25 cm through, and the 7.5 cm
 * the first pass grew was four pixels at 20 m. */
export const PRESETS: readonly TreePreset[] = [
  {
    name: 'birch_a',
    species: 'birch',
    seed: 11,
    // Every comment below is the GENERATED bounding box, measured by
    // tools/wip/run_tree_sandbox.mjs (the presets are not a sketch of the shape, they are
    // its only source, and the wind law + impostor frame read the same box).
    // 9.4 m tall x 4.3 m across, 4.1 k tris.
    length: [4.2, 2.4, 1.4, 0.9],
    radius: [0.115, 0.075, 0.045, 0.024],
    children: [5, 4, 3],
    angle: [40, 55, 66],
    start: [0.3, 0.55, 0.75],
    leaves: 6,
    leafSize: 0.5,
    bark: [0.23, 0.2, 0.16] // birch: pale, and warm - a neutral grey trunk reads blue
  },
  {
    name: 'birch_b',
    species: 'birch',
    seed: 47,
    // 8.6 m tall x 4.1 m across, 4.4 k tris.
    length: [3.6, 2.2, 1.3, 0.8],
    radius: [0.13, 0.085, 0.05, 0.026],
    children: [4, 4, 3],
    angle: [44, 58, 68],
    start: [0.26, 0.52, 0.72],
    leaves: 7,
    leafSize: 0.55,
    bark: [0.2, 0.17, 0.135]
  },
  {
    name: 'pine_a',
    species: 'pine',
    seed: 19,
    // 14.5 m tall x 6.5 m across, 5.2 k tris.
    length: [7.5, 3.2, 1.9, 1.1],
    radius: [0.22, 0.14, 0.085, 0.045],
    children: [5, 4, 3],
    // Wide angles from low on the trunk: the branches leave the stem almost
    // horizontally near the ground and shorter higher up, which is the cone.
    angle: [68, 72, 76],
    start: [0.1, 0.3, 0.52],
    leaves: 6,
    leafSize: 0.85,
    bark: [0.085, 0.06, 0.045] // pine: dark red-brown, and a trunk this thick reads it
  },
  {
    name: 'pine_b',
    species: 'pine',
    seed: 83,
    // 16.1 m tall x 6.7 m across, 4.6 k tris.
    length: [8.5, 3.6, 2.1, 1.2],
    radius: [0.26, 0.16, 0.095, 0.05],
    children: [4, 4, 3],
    angle: [64, 70, 75],
    start: [0.12, 0.34, 0.56],
    leaves: 6,
    leafSize: 0.95,
    bark: [0.075, 0.052, 0.04]
  },
  {
    name: 'broadleaf_a',
    species: 'broadleaf',
    seed: 29,
    // 11.2 m tall x 6.6 m across, 6.4 k tris.
    length: [2.6, 4.6, 2.6, 1.3],
    radius: [0.2, 0.13, 0.08, 0.042],
    children: [5, 4, 3],
    angle: [55, 66, 74],
    start: [0.14, 0.36, 0.56],
    leaves: 7,
    leafSize: 0.7,
    bark: [0.13, 0.1, 0.078]
  },
  {
    name: 'broadleaf_b',
    species: 'broadleaf',
    seed: 61,
    // 10.3 m tall x 6.4 m across, 6.4 k tris.
    length: [2.4, 4.2, 2.4, 1.2],
    radius: [0.22, 0.145, 0.09, 0.046],
    children: [5, 4, 3],
    angle: [58, 68, 76],
    start: [0.12, 0.34, 0.54],
    leaves: 7,
    leafSize: 0.75,
    bark: [0.14, 0.11, 0.085]
  }
];

/** ez-tree's shipped `build/ez-tree.es.d.ts` is wrong about its own enums: it
 * declares `LeafType.Pine_1` / `Oak_1` (bundling artefacts) while
 * `build/ez-tree.es.js` exports `{ Ash, Aspen, Pine, Oak }`, and its namespace types
 * are not assignable to anything usable either. So the three enum objects cross into
 * `applyPreset` under the keys the BUILD actually ships (checked against
 * build/ez-tree.es.js), and the cast at the call site is where the library's defect
 * is contained. If a release fixes the .d.ts, delete these and take
 * `typeof BarkType` on the parameters instead. */
export interface BarkEnum {
  Birch: string;
  Oak: string;
  Pine: string;
  Willow: string;
}
export interface LeafEnum {
  Ash: string;
  Aspen: string;
  Pine: string;
  Oak: string;
}
export interface BillboardEnum {
  Single: string;
  Double: string;
}

/** Apply one preset to ez-tree's live option block. The keys are the 1.1 API:
 * `branch.length`/`radius`/`children` are per-LEVEL maps and the README's older
 * `trunkLength`/`sectionCount` keys are silently ignored (which is how the first
 * shrub spike grew a 42 m oak).
 *
 * Every per-level map carries keys 0..3 even though only three levels grow: the
 * trunk builder reads level 3 whatever `levels` says, and a missing key throws
 * `Cannot read properties of undefined (reading 'vertex')` inside `generate()`. */
export function applyPreset(
  o: EzTree['options'],
  p: TreePreset,
  barkTypes: BarkEnum,
  leafTypes: LeafEnum,
  billboardTypes: BillboardEnum
): void {
  o.seed = p.seed;
  o.bark.type =
    p.species === 'birch' ? barkTypes.Birch : p.species === 'pine' ? barkTypes.Pine : barkTypes.Oak;
  // The bark map exists only so the leaf map comes with it; both shaders draw a
  // flat bark colour (tree.frag.glsl).
  o.bark.textured = true;
  o.bark.flatShading = false;
  /* THREE levels, always - not a preset knob. At `levels = 4` ez-tree 1.1 fills
   * the branch geometry with NaN (its `children` map has no level-3 entry, so the
   * recursion multiplies by `undefined`), and every leaf card that hangs off a
   * branch tip inherits it: 36 408 NaN floats for a birch, measured by
   * tools/wip/tree_nan.html, which is also what tunes the sizes below. Three
   * levels still gives trunk -> primary -> twig, which is all a 10 m silhouette
   * or an 8-view bake can show. Re-test with the probe before raising this. */
  o.branch.levels = 3;
  o.branch.length = { 0: p.length[0], 1: p.length[1], 2: p.length[2], 3: p.length[3] };
  o.branch.radius = { 0: p.radius[0], 1: p.radius[1], 2: p.radius[2], 3: p.radius[3] };
  // A trunk needs more length along it than a shrub does, so 4 sections on the
  // trunk and 3 on the first twig level: the bend in the wind is drawn by these.
  o.branch.sections = { 0: 5, 1: 4, 2: 2, 3: 1 };
  o.branch.segments = { 0: 6, 1: 5, 2: 4, 3: 3 };
  o.branch.children = { 0: p.children[0], 1: p.children[1], 2: p.children[2] };
  o.branch.angle = { 1: p.angle[0], 2: p.angle[1], 3: p.angle[2] };
  o.branch.start = { 1: p.start[0], 2: p.start[1], 3: p.start[2] };
  o.branch.taper = { 0: 0.72, 1: 0.7, 2: 0.7, 3: 0.7 };
  o.branch.twist = { 0: 0, 1: 0, 2: 0, 3: 0 };
  // Less gnarl than a shrub: a 15 m trunk that wiggles at 1 m scale reads as coral.
  o.branch.gnarliness = { 0: 0.06, 1: 0.16, 2: 0.22, 3: 0.24 };
  o.branch.force.strength = 0.02;
  o.leaves.type = leafTypes[LEAF_SPRITE[p.species]];
  o.leaves.billboard = billboardTypes.Double;
  o.leaves.count = p.leaves;
  o.leaves.start = 0.05;
  o.leaves.size = p.leafSize;
  o.leaves.sizeVariance = 0.4;
  o.leaves.alphaTest = 0.5;
  o.trellis.enabled = false;
}
