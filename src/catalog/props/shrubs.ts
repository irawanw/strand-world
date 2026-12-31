/* shrubs.ts (SC1-S3) - ez-tree's three shipped SHRUB presets, one row per kind.
 *
 * These are the presets the bush kind plants (user 05:50: "use all of kind of tree and
 * brush and leaves from there rather to invent ourself"). Each is a 19-31 m giant - the
 * spike that grew a 42 m oak into the sward - so unlike the trees their scale is per
 * KIND, not per slot: `look.scale` is where `config/ezTreeKinds.ts`'s `EZ_BUSH_SCALE`
 * lived, and that table is now derived from these three numbers.
 *
 * The heights are measured off the built box (recorded with the table it replaces: Bush 1
 * 28.28 m raw -> 1.10 m, Bush 2 31.10 m -> 1.09 m, Bush 3 19.18 m -> 1.00 m), and the
 * band all three carry is that measurement: the scatter then scales a shrub 0.9-2.0x
 * (`config/scatterKindValues.ts` BUSH_TUNING), which keeps the on-screen shrub in the
 * brief's 0.9-2.0 m band instead of becoming a small tree.
 *
 * What is NOT here: `EZ_BUSH_DETAIL`, the one mesh-LOD thinning the shrub shares
 * (`createGeometry(detail)`'s own knobs, identical for all three). It is a per-LOD build
 * parameter, not a kind property, so it stays in `config/ezTreeKinds.ts` until a second
 * shrub profile wants a different one. */
import type { EzPropRow } from './rows';

export const EZ_SHRUB_ROWS: readonly EzPropRow[] = [
  {
    id: 'bush_1', slot: 'bush', profile: 'bush', shadow: true,
    source: { lib: 'eztree', preset: 'Bush 1' },
    look: { bark: 'Bark001', leaf: 'ash', trunkM: 0.1, scale: 0.039 },
    size: [1.0, 1.1],
    reason: "ez-tree's own shrub preset (28.28 m raw, 1.10 m at its scale); ash sprite"
  },
  {
    id: 'bush_2', slot: 'bush', profile: 'bush', shadow: true,
    source: { lib: 'eztree', preset: 'Bush 2' },
    look: { bark: 'Bark001', leaf: 'aspen', trunkM: 0.1, scale: 0.035 },
    size: [1.0, 1.1],
    reason: "ez-tree's own shrub preset (31.10 m raw, 1.09 m); aspen sprite"
  },
  {
    id: 'bush_3', slot: 'bush', profile: 'bush', shadow: true,
    source: { lib: 'eztree', preset: 'Bush 3' },
    look: { bark: 'Bark001', leaf: 'pine', trunkM: 10.96, scale: 0.052 },
    size: [1.0, 1.1],
    reason: "ez-tree's own shrub preset (19.18 m raw, 1.00 m); pine sprite, the conifer understorey"
  }
];
