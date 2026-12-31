/* slots.ts (SC1-BRIEF S3) - what placement asks for, by NAME.
 *
 * A slot is the word the scatter's habitat gates and (in ECO1) an ecotope use: birch for
 * the moist valley floor, pine for the higher dry slope, broadleaf for the low sheltered
 * ground, bush for the shrub layer. It is deliberately NOT a species: a slot is a role in
 * the landscape, and the rows in `trees.ts`/`shrubs.ts` are what fill it.
 *
 * `kinds` is in the order the grove picker assigns variants, and that order IS the model
 * index (`world/scatter/trees.ts`: model = species * variants + variant), so it is data
 * and it is pinned by `catalog.test.ts`. `scale` is the uniform scale on a giant preset
 * that makes the slot's mean planted height equal the v1 species' mean it was matched to
 * (planner 12:50 fix 2, measured with `--heights on`); the shrub slot's is 1 because its
 * three kinds each carry their own.
 *
 * The shore and scree slots are here too, for the two kinds that are not habitat-planted
 * (palms on the shore line, stones on the scree) - they are declared in `shore.ts` and
 * `scree.ts` and their geometry is still built by their own module. */
import type { SlotRow } from './rows';

export const PROP_SLOTS: readonly SlotRow[] = [
  {
    slot: 'birch',
    kinds: ['aspen_small', 'aspen_medium', 'aspen_large'],
    scale: 0.126,
    reason: "aspen is the Populus catkin tree birch resembles; ez-tree's aspen sprite is autumn gold (mean RGB 195,150,55, see treePresets.ts) - kept as shipped, the user judges it in the lab shots"
  },
  {
    slot: 'pine',
    kinds: ['pine_small', 'pine_medium', 'pine_large'],
    scale: 0.29,
    reason: "pine_small/medium/large are ez-tree's authored evergreen conifers, the conifer slot's own shapes"
  },
  {
    slot: 'broadleaf',
    // A new kind joins a slot at the END of its list: the variant index is what the
    // picker assigns (`model = species * variants + variant`), so appending is the one
    // position that never renumbers a kind another row already placed.
    kinds: ['oak_small', 'oak_medium', 'oak_large', 'ash_small', 'ash_medium', 'ash_large', 'oak_medium_b'],
    scale: 0.145,
    reason: "oak_* + ash_* are ez-tree's authored broadleaf canopies for the low sheltered slot, each in small/medium/large"
  },
  {
    slot: 'bush',
    kinds: ['bush_1', 'bush_2', 'bush_3'],
    scale: 1,
    reason: "bush_1/2/3 are ez-tree's authored shrub presets, already shrub-sized (each carries its own scale)"
  },
  {
    slot: 'shore',
    kinds: ['palm_a', 'palm_b'],
    scale: 1,
    reason: 'the shore line stand; both shapes are ours, not ez-tree presets, and stay built by render/scatter/palm.ts'
  },
  {
    slot: 'scree',
    kinds: ['rock_field'],
    scale: 1,
    reason: 'the stone kind: one row for the kind, whose variants are procedural seeds of the same generator'
  }
];
