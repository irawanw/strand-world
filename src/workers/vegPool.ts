/* vegPool.ts - browser-side factory for the ground-cover placement worker
 * (CPU1.4). Mirrors terrainPool.ts: the only file touching `new Worker` so
 * vegJob.ts stays Node-testable. Two slots: placement is a background service
 * (never on the frame's critical path), and each slot keeps its own height
 * field, so a second slot only pays for the initial bake.
 * The DEM window goes in as the pool bootstrap (one `dem:set` per slot), the
 * same bytes the terrain pool got - the worker then samples the identical
 * ground. `dem` is read at construction, before any system submits. */
import { WorkerAdapter, WorkerPool } from './pool';
import { DECODE_GAP_MS, followGround, makeDemSet } from './demChannel';
import type { VegCellsResult } from './vegJob';
import type { DemSource } from '../world/dem/demMap';

export function createVegPool(dem?: DemSource | null): WorkerPool<VegCellsResult> {
  const pool = new WorkerPool<VegCellsResult>(
    () =>
      new WorkerAdapter(
        new Worker(new URL('./veg.worker.ts', import.meta.url), { type: 'module' })
      ),
    2,
    dem ? makeDemSet(dem.bytes) : null
  );
  followGround(dem, (msg) => pool.broadcast(msg, DECODE_GAP_MS));
  return pool;
}
