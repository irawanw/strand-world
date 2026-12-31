/* veg_cell_cost.mjs - throwaway (CPU1): how long does ONE worker-side cell cost?
 * The 11-02 flight traces show the veg worker draining only ~23 tree cells/s
 * (queue saturated at 24, tree hole stuck at 474-690 m). This times the exact
 * worker path (VegJob.init + cells batch) around the flight start cell, cold.
 * Run: npx vitest run --config vitest.config.ts  ... or: npx tsx tools/veg_cell_cost.mjs */
import { VegJob } from '../src/workers/vegJob.ts';
import { SCATTER_V1 } from '../src/config/scatter.ts';

const SIZES = [
  { heightM: 12, acrossM: 6 },
  { heightM: 9, acrossM: 5 },
  { heightM: 14, acrossM: 7 },
  { heightM: 11, acrossM: 5.5 },
  { heightM: 13, acrossM: 6.5 },
  { heightM: 10, acrossM: 4.5 }
];
for (const kind of ['tree', 'palm', 'bush', 'rock']) {
  const job = new VegJob(null);
  job.init({ kind, seed: 7, modelCount: 6, sizes: SIZES, cfg: SCATTER_V1 });
  // batch of 24 cells around the flight start (-2000,-4400) -> cell coords
  const c0 = Math.floor(-2000 / SCATTER_V1[kind].cellM);
  const d0 = Math.floor(-4400 / SCATTER_V1[kind].cellM);
  const keys = new Int32Array(48);
  for (let i = 0; i < 24; i++) {
    keys[i * 2] = c0 + (i % 6) - 3 + Math.floor(i / 6) * 40;
    keys[i * 2 + 1] = d0 + Math.floor(i / 6) * 30;
  }
  const t0 = performance.now();
  const res = job.cells(kind, keys);
  const ms = (performance.now() - t0) / 24;
  console.log(`${kind}: ${ms.toFixed(2)} ms/cell (records ${res.data.length / 12})`);
}
