/* shorePool.ts - browser glue for the shore worker.
 * Purpose: the only place the shore worker is constructed, so shoreJob.ts and
 * world/depth stay testable in Node with mock workers, and `render/water` never
 * touches `Worker` directly.
 * Inputs: the elevation window (`DemSource`, the DEM), installed as the worker's
 * bootstrap message before any bake.
 * Outputs: `createShorePool()` (a one-worker pool) and `bakeShoreBytes()`, which
 * submits one `shore:bake` and resolves with the two fields plus their centre.
 * Invariants: one worker and ONE task key - a bake is hundreds of ms, and a moving
 * camera must CANCEL the previous window rather than queue a backlog of stale surf
 * zones. The result echoes its own centre, so a bake that lands late is uploaded with
 * its own uniforms or dropped (render/water/shoreMap.ts).
 * How to change safely: the Vite `new URL(...)` pattern must stay literal, it is what
 * bundles the worker as a module worker. A second worker only helps if the bake time
 * becomes the limiter on a slow CPU; the fade already hides latency. */
import { WorkerAdapter, WorkerPool } from './pool';
import { followGround, makeDemSet } from './demChannel';
import type { ShoreJobResult, ShoreRequest } from './shoreJob';
import type { DemSource } from '../world/dem/demMap';

export function createShorePool(dem?: DemSource | null): WorkerPool<ShoreJobResult, never> {
  const pool = new WorkerPool<ShoreJobResult, never>(
    () =>
      new WorkerAdapter(
        new Worker(new URL('./shore.worker.ts', import.meta.url), { type: 'module' })
      ),
    1,
    dem ? makeDemSet(dem.bytes) : null
  );
  followGround(dem, (msg) => pool.broadcast(msg));
  return pool;
}

/** Start one shore bake. The fixed key is the cancellation policy (see header). */
export function bakeShoreBytes(
  pool: WorkerPool<ShoreJobResult, never>,
  req: ShoreRequest
): Promise<ShoreJobResult> {
  return pool.submit({
    type: 'shore:bake',
    payload: req,
    key: 'shore',
    priority: 0
  });
}
