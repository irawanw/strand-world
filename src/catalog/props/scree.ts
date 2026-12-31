/* scree.ts (SC1-S3) - the stone kind, declared as one row.
 *
 * The rock kind is ONE kind with many variants: `world/scatter/scatter.ts`'s generator
 * packs a fixed set of procedural shapes (the same rockgen-style displacement from a
 * seeded sphere, no library, no species name) and the stream draws one bucket pair per
 * variant. A row per variant would name fifteen things that have no name and no meaning
 * outside the pack order, so the row is the KIND, and its variants stay what they are:
 * seeds of one generator, indexed by the model number the planner assigns.
 *
 * `size` is the band the kind's own tuning documents - "the models themselves span
 * 0.36-4.2 m across" (`config/scatterKinds.ts`, the comment on `scaleMin`/`scaleMax`) -
 * before `ROCK_TUNING.scaleMin/scaleMax` (0.35-2.2) multiplies it per instance.
 *
 * Its profile is `rock`: the horizon rule, where a stone keeps its form while it sinks
 * and only fully-under is gone (`lod/profiles.ts`), which is the one profile with no
 * near/mid/far bands at all. */
import type { BuiltPropRow } from './rows';

export const ROCK_ROWS: readonly BuiltPropRow[] = [
  {
    id: 'rock_field', slot: 'scree', profile: 'rock', shadow: true,
    source: { lib: 'rockgen', preset: 'rock_field' },
    look: {},
    size: [0.36, 4.2],
    reason: 'the stone kind: procedural seeds of one generator, on scree and shore alike, sized 0.36-4.2 m across'
  }
];
