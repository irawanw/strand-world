/* vegJob.test.ts - the CPU1.4 contract: a cell generated in the worker is
 * BIT-IDENTICAL to the same cell generated on the main thread. The worker and
 * the scatter systems build the same HeightV1 (null DEM here, the real window
 * there - both sides take the same constructor), the same MaterialFields and
 * the same CellScatter, so any divergence is a wiring bug, not a float drift.
 * If this test fails, the two threads place different vegetation and the
 * screenshots stop being reproducible - fix the job, do not relax the assert. */
import { describe, expect, it } from 'vitest';
import { VegJob } from './vegJob';
import { createHeightField } from '../world/height/createField';
import { MaterialFields } from '../world/materials/fields';
import { WATER_V1 } from '../config/water';
import { SCATTER_V1 } from '../config/scatter';
import { createRockScatter, createBushScatter } from '../world/scatter/flora';
import { createTreeScatter } from '../world/scatter/trees';
import { createPalmScatter } from '../world/scatter/palms';
import {
  INSTANCE_STRIDE,
  type CellScatter,
  type ModelSize,
  type ScatterProbe
} from '../world/scatter/scatter';

const SEED = 7;
const SIZES: ModelSize[] = [
  { heightM: 1.2, acrossM: 2.4 },
  { heightM: 0.8, acrossM: 1.6 }
];

/** The tree kind's own fixture. Its model-index space is species-major with
 * TREE_VARIANTS_PER_SPECIES per species, and createTreeScatter now asserts the counts
 * sum to the loaded mesh count (TE1: an ez-tree slot carries 3 or 6 presets), so a
 * 2-entry array is not a legal tree fixture any more. */
const TREE_SIZES: ModelSize[] = Array.from({ length: 6 }, (_, i) =>
  i % 2 === 0 ? { heightM: 1.2, acrossM: 2.4 } : { heightM: 0.8, acrossM: 1.6 });

const sizesFor = (kind: 'rock' | 'bush' | 'tree' | 'palm'): ModelSize[] =>
  kind === 'tree' ? TREE_SIZES : SIZES;

function oracleScatter(kind: 'rock' | 'bush' | 'tree' | 'palm'): CellScatter {
  const height = createHeightField(SEED, null);
  const sizes = sizesFor(kind);
  const probe: ScatterProbe = {
    height,
    fields: new MaterialFields(SEED, height),
    seaLevelM: WATER_V1.seaLevelM
  };
  return kind === 'rock'
    ? createRockScatter(SEED, sizes.length, sizes, probe)
    : kind === 'bush'
      ? createBushScatter(SEED, sizes.length, sizes, probe)
      : kind === 'tree'
        ? createTreeScatter(SEED, sizes.length, sizes, probe)
        : createPalmScatter(SEED, sizes.length, sizes, probe);
}

const KEYS = Int32Array.from([-3, 4, 0, 0, 117, -208, 5, 5, 640, -640]);

describe('vegJob (CPU1.4 placement worker)', () => {
  for (const kind of ['rock', 'bush', 'tree', 'palm'] as const) {
    it(`${kind}: worker records equal main-thread records, cell for cell`, () => {
      const job = new VegJob(null);
      job.init({
        kind, seed: SEED, modelCount: sizesFor(kind).length, sizes: sizesFor(kind),
        cfg: SCATTER_V1, real: false
      });
      const res = job.cells(kind, KEYS);
      expect(res.offsets.length).toBe(KEYS.length / 2 + 1);

      const scatter = oracleScatter(kind);
      const scratch = new Float32Array(4096 * INSTANCE_STRIDE);
      for (let c = 0; c < KEYS.length / 2; c++) {
        const n = scatter.generateCell(KEYS[c * 2]!, KEYS[c * 2 + 1]!, scratch, 0);
        expect(res.offsets[c + 1]! - res.offsets[c]!).toBe(n);
        const workerRun = res.data.slice(
          res.offsets[c]! * INSTANCE_STRIDE,
          res.offsets[c + 1]! * INSTANCE_STRIDE
        );
        expect(workerRun).toEqual(scratch.slice(0, n * INSTANCE_STRIDE));
      }
    });
  }

  it('a second init for the same kind is a no-op (idempotent piggyback)', () => {
    const job = new VegJob(null);
    const init = {
      kind: 'rock' as const,
      seed: SEED,
      modelCount: SIZES.length,
      sizes: SIZES,
      cfg: SCATTER_V1,
      real: false
    };
    job.init(init);
    const first = job.cells('rock', KEYS);
    job.init(init); // every real message carries the init again
    const second = job.cells('rock', KEYS);
    expect(second.data).toEqual(first.data);
  });
});
