/* depthPool.ts - browser glue for the depth worker.
 * Purpose: the only place the depth worker is constructed, so depthJob.ts and
 * world/depth stay testable in Node with mock workers, and `render/water` never
 * touches `Worker` directly.
 * Inputs: the elevation window (`DemSource`, the DEM), installed as the worker's
 * bootstrap message before any bake.
 * Outputs: `createDepthPool()` (a one-worker pool) and `bakeDepth()`, which submits
 * one `depth:bake` and resolves with the float32 window.
 * Invariants: one worker and ONE task key - a bake is ~50 ms, and a moving camera
 * must CANCEL the previous window rather than queue a backlog of stale ones. The
 * result echoes its own centre, so a bake that lands after the camera moved is
 * either dropped by the caller or uploaded with its own uniforms, never mixed.
 * How to change safely: the Vite `new URL(...)` pattern must stay literal, it is
 * what bundles the worker as a module worker. */
import { WorkerAdapter, WorkerPool } from './pool';
import { followGround, makeDemSet } from './demChannel';
import type { DepthBake, DepthRequest } from './depthJob';
import type { DemSource } from '../world/dem/demMap';

export function createDepthPool(dem?: DemSource | null): WorkerPool<DepthBake, never> {
  const pool = new WorkerPool<DepthBake, never>(
    () =>
      new WorkerAdapter(
        new Worker(new URL('./depth.worker.ts', import.meta.url), { type: 'module' })
      ),
    1,
    dem ? makeDemSet(dem.bytes) : null
  );
  followGround(dem, (msg) => pool.broadcast(msg));
  return pool;
}

/** Start one depth bake. The fixed key is the cancellation policy (see header). */
export function bakeDepth(pool: WorkerPool<DepthBake, never>, req: DepthRequest): Promise<DepthBake> {
  return pool.submit({
    type: 'depth:bake',
    payload: req,
    key: 'depth',
    priority: 0
  });
}
