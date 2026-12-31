/* shore.ts (SC1-S3) - the two palms, declared as catalog rows.
 *
 * DECLARATION, not the build: a palm's shape is not an ez-tree preset (the library ships
 * none), it is `render/scatter/palm.ts`'s own `PALM_SHAPES` table - trunk radii, ring
 * count, frond count and sag - and that table stays there tonight. What moved here is the
 * kind's identity: its id, the slot that asks for it, the LOD profile that decides its
 * forms (`tree_v1b`: mesh near, card far, the same rule the palms run today), and the
 * size band its builder documents. SC2 folds the shape numbers into the row when the four
 * families become one Props renderer; until then a reader of this file can see the shore's
 * two kinds without opening a system, and `catalogRatchet.test.ts` counts the names.
 *
 * `size` is the band `render/scatter/palm.ts` states as its target ("a coconut-type palm
 * is 6-8 m with a 3 m crown"); `buildPalm` reports each shape's exact built height, and
 * `PALM_TUNING.scaleMin/scaleMax` (0.8-1.3) varies it per instance. */
import type { BuiltPropRow } from './rows';

export const PALM_ROWS: readonly BuiltPropRow[] = [
  {
    id: 'palm_a', slot: 'shore', profile: 'tree_v1b', shadow: true,
    source: { lib: 'palm', preset: 'palm_a' },
    look: {},
    size: [6, 8],
    reason: 'the taller shore palm (trunk 6.4 m to the crown in its own table); the stand mixes both shapes'
  },
  {
    id: 'palm_b', slot: 'shore', profile: 'tree_v1b', shadow: true,
    source: { lib: 'palm', preset: 'palm_b' },
    look: {},
    size: [6, 8],
    reason: 'the shorter, more leaning shore palm (trunk 5.1 m, lean 1.5 m); the second shape of every stand'
  }
];
