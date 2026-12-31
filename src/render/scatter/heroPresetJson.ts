/* heroPresetJson.ts (OAK1-L6) - the hero plant's SHAPE as a ROW, and the JSON ->
 * TreePreset mapping, split out of heroAssets.ts so both are readable WITHOUT a
 * browser: this file imports nothing at runtime (types only, erased), so
 * `tools/oak_shape_probe.mjs` grows a row headless with the SAME mapping the game
 * uses and prints its box, instead of a tool that re-invents the mapping and drifts.
 *
 * Inputs: an ez-tree preset JSON as text (the hero rows are `?raw` imports) plus the
 * two giant-scales from config/hero.ts. Outputs: a `TreePreset` for
 * `treePresets.applyPreset`, or nothing (a row is data; `heroAssets` grows it).
 *
 * Invariants:
 * - One row per look. The game grows `HERO_OAK_SHAPE` (src/assets/hero/oak_medium.json
 *   through the shipped mapping and the TB1 overrides); the tree lab grows its own row
 *   (config/oakLab.ts:OAK_LAB_SHAPE). `loadHeroAssets` takes the row as its LAST,
 *   optional argument, so the game's call cannot move.
 * - A row is VALUES: a preset JSON, and at most the two hero-only overrides below.
 *   No row may carry a shape rule, a shader, or a kind-specific branch of code.
 * How to change safely: to try a new shape, copy the JSON, change numbers, grow it with
 * the probe (`node --experimental-strip-types tools/oak_shape_probe.mjs`), shoot it in
 * the lab. Never edit src/assets/hero/oak_medium.json - that is the game's tree. */
import type { TreePreset } from './treePresets';

/** The slice of ez-tree's preset JSON this file maps (the JSON arrives `?raw`
 * because tsconfig has no resolveJsonModule; the keys are the library's own). */
export interface PresetJson {
  seed: number;
  branch: {
    length: Record<string, number>;
    radius: Record<string, number>;
    start: Record<string, number>;
    children: Record<string, number>;
    angle: Record<string, number>;
  };
  leaves: { count: number; size: number };
}

/** One hero-oak build: which preset JSON to grow, and the two hero-only overrides
 * the shipped row needs on top of it. A row that carries its OWN final numbers (the
 * lab's `oak_lab.json` writes its real `leaves.count` and `branch.sections`) sets
 * neither, and `heroAssets` then touches nothing the JSON did not say. */
export interface HeroShapeRow {
  /** what this row is called in the probe output and the report. */
  readonly name: string;
  /** the ez-tree preset JSON, as text. */
  readonly raw: string;
  /** Multiply the JSON's leaves.count (the shipped row's x3, TB1 review 02:36:
   * "18 cards/branch left lime tufts at the twig tips"). */
  readonly leafMul?: number;
  /** Override branch.sections/segments: a number sets levels 0-1 (the shipped row's
   * 9: TB1 review 03:06, "limbs read as straight sticks with one hard elbow"); a
   * 4-list sets each level, so a row can also give its branch and TWIG levels control
   * points (the pinned 2 and 1 make every twig a straight needle). */
  readonly sections?: number | readonly [number, number, number, number];
  /** Override branch.gnarliness for levels 0-3. `applyPreset` pins it to
   * {0.06, 0.16, 0.22, 0.24} for every tree in the game, so a row that wants
   * CROOKED limbs says so here instead of editing the shared mapping. */
  readonly gnarl?: readonly [number, number, number, number];
}

/** JSON -> our TreePreset, with the giant-scales applied. Species picks the
 * sprite pair through LEAF_SPRITE: `broadleaf` is oak bark + oak leaf (the
 * oak_medium preset's own pair); the bush wants birch's ASH sprite (a green
 * shrub leaf - bush_3's authored pine needles would make it a conifer), and its
 * own oak bark, which `applyPreset` cannot pair - the
 * caller patches `options.bark.type` back to Oak, one line, commented there. */
export function presetFromJson(
  raw: string, name: string, species: TreePreset['species'],
  ls: number, rs: number, bark: readonly [number, number, number]
): TreePreset {
  const j = JSON.parse(raw) as PresetJson;
  const at = (o: Record<string, number>, k: string): number => o[k] ?? 0;
  const lv = (o: Record<string, number>, f: number): [number, number, number, number] =>
    [at(o, '0') * f, at(o, '1') * f, at(o, '2') * f, at(o, '3') * f];
  const cv = (o: Record<string, number>): [number, number, number] => [at(o, '0'), at(o, '1'), at(o, '2')];
  const kv = (o: Record<string, number>): [number, number, number] => [at(o, '1'), at(o, '2'), at(o, '3')];
  return {
    name,
    seed: j.seed,
    species,
    length: lv(j.branch.length, ls),
    /* Only the TRUNK radius carries `rs`. ez-tree grows each child with
     * `radius[level] * parentSectionRadius` (tree.js, childBranchRadius - a
     * metre product, not a fraction), so scaling every level by rs shrinks
     * tips by rs^depth: at rs 0.34 the last-level twigs came out 1 mm wide
     * and drew as the dark WIRES over the crown the planner saw (TB1 review
     * 01:58). The parent factor already brings rs down the chain exactly
     * once per level, so the raw per-level values keep the tree's own
     * silhouette proportions; tools/tb1_branch_stats.mjs A-vs-B prints it. */
    radius: [at(j.branch.radius, '0') * rs, at(j.branch.radius, '1'), at(j.branch.radius, '2'), at(j.branch.radius, '3')],
    children: cv(j.branch.children),
    angle: kv(j.branch.angle),
    start: kv(j.branch.start),
    leaves: j.leaves.count,
    /* Leaf cards get their OWN half-scale knob: the preset sprite at full
     * lengthScale is a 0.5 m card that reads as fluff at 3 m (planner TB1
     * review 01:58 - "as realistic as possible"); half size reads leafy. */
    leafSize: j.leaves.size * ls * 0.5,
    bark
  };
}
