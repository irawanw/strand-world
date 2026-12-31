/* trees.ts (SC1-S3) - the twelve shipped ez-tree TREE presets, one row per kind.
 *
 * Every number here is copied from `vendor/ez-tree/presets/<id>.json` (bark set, leaf
 * sprite, level-0 branch length) or measured off the planted grove - see the source
 * note on each `size`. This is the file the brief's A1 test points at: a thirteenth
 * tree is a row in here, not a code change.
 *
 * Order is load-bearing. `config/ezTreeKinds.ts` derives `EZ_PRESETS` from this array
 * in declaration order, and the model index is built from that order (species-major,
 * `world/scatter/trees.ts`), so reordering these rows moves every tree in the world.
 * `catalog.test.ts` pins the order against the table it replaced.
 *
 * `size` is the SLOT's measured planted band in metres: at the user cam, same seed and
 * hour, `__STRAND.groveDump` (`--heights on`) gave aspen 5.7/10.8/16.1, oak+ash
 * 7.5-16.6, pine 5.8/7.3/9.8 (the measurement behind the slot scales, recorded in
 * `config/ezTreeKinds.ts`). Per-KIND heights for the broadleaf slot were never measured
 * separately, so its three oaks and three ashes carry the slot's band rather than a
 * number invented for them. */
import type { EzPropRow } from './rows';

export const EZ_TREE_ROWS: readonly EzPropRow[] = [
  // ash_* - broadleaf slot, the second of the two authored broadleaf canopies.
  {
    id: 'ash_small', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Ash Small' },
    look: { bark: 'Bark001', leaf: 'ash', trunkM: 23.87 },
    size: [7.5, 16.6],
    reason: "ez-tree's authored small ash; the low sheltered broadleaf slot's smallest variant"
  },
  {
    id: 'ash_medium', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Ash Medium' },
    look: { bark: 'Bark001', leaf: 'ash', trunkM: 43.47 },
    size: [7.5, 16.6],
    reason: "ez-tree's authored medium ash"
  },
  {
    id: 'ash_large', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Ash Large' },
    look: { bark: 'Bark001', leaf: 'ash', trunkM: 45 },
    size: [7.5, 16.6],
    reason: "ez-tree's authored large ash; a Large stays the biggest tree in its slot"
  },
  // aspen_* - the birch slot (Populus, birch's closest relative in the shipped set).
  {
    id: 'aspen_small', slot: 'birch', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Aspen Small' },
    look: { bark: 'Bark002', leaf: 'aspen', trunkM: 23.99 },
    size: [5.7, 5.7],
    reason: 'aspen is the catkin-bearing Populus the moist valley slot plants for birch; measured 5.7 m planted'
  },
  {
    id: 'aspen_medium', slot: 'birch', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Aspen Medium' },
    look: { bark: 'Bark002', leaf: 'aspen', trunkM: 50 },
    size: [10.8, 10.8],
    reason: 'the slot\'s middle variant; measured 10.8 m planted'
  },
  {
    id: 'aspen_large', slot: 'birch', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Aspen Large' },
    look: { bark: 'Bark002', leaf: 'aspen', trunkM: 69.6 },
    size: [16.1, 16.1],
    reason: 'the slot\'s tallest; measured 16.1 m planted, still inside the v1 birch band it was scaled to match'
  },
  // oak_* - broadleaf slot, the first of the two canopies.
  {
    id: 'oak_small', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Oak Small' },
    look: { bark: 'Bark001', leaf: 'oak', trunkM: 28.08 },
    size: [7.5, 16.6],
    reason: "ez-tree's authored small oak, the broadleaf slot's own canopy"
  },
  {
    id: 'oak_medium', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Oak Medium' },
    look: { bark: 'Bark001', leaf: 'oak', trunkM: 37.24 },
    size: [7.5, 16.6],
    reason: "ez-tree's authored medium oak"
  },
  {
    id: 'oak_large', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Oak Large' },
    look: { bark: 'Bark001', leaf: 'oak', trunkM: 47.7 },
    size: [7.5, 16.6],
    reason: "ez-tree's authored large oak"
  },
  // pine_* - the only evergreen the library ships, the conifer slot's own shapes.
  {
    id: 'pine_small', slot: 'pine', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Pine Small' },
    look: { bark: 'Bark003', leaf: 'pine', trunkM: 39.55 },
    size: [5.8, 5.8],
    reason: 'the higher dry slope\'s conifer; measured 5.8 m planted at the slot scale that matches the v1 pine band'
  },
  {
    id: 'pine_medium', slot: 'pine', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Pine Medium' },
    look: { bark: 'Bark003', leaf: 'pine', trunkM: 50 },
    size: [7.3, 7.3],
    reason: 'the slot\'s middle variant; measured 7.3 m planted'
  },
  {
    id: 'pine_large', slot: 'pine', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Pine Large' },
    look: { bark: 'Bark003', leaf: 'pine', trunkM: 65.25 },
    size: [9.8, 9.8],
    reason: 'the slot\'s tallest; measured 9.8 m planted'
  },
  /* SC1-S3's A1 proof, and the reason this folder exists: the same shipped preset grown
   * from a SECOND seed (the JSON's own is 35729), so it is a distinct tree with a
   * distinct id and nothing outside these two data files was touched to get it. The
   * preset is still applied verbatim - `render/scatter/ezTreeAssets.ts` hands
   * `Tree.loadPreset` the row's `preset` and then sets `options.seed`, which is ez-tree's
   * own determinism knob; no shape field, no level, no radius is edited. */
  {
    id: 'oak_medium_b', slot: 'broadleaf', profile: 'tree3d', shadow: true,
    source: { lib: 'eztree', preset: 'Oak Medium', seed: 41173 },
    look: { bark: 'Bark001', leaf: 'oak', trunkM: 37.24 },
    size: [7.5, 16.6],
    reason: "the shipped Oak Medium preset, second seed: the grove's 16th kind, added as a row"
  },
];
