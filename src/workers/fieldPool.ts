/* fieldPool.ts - browser glue for the field worker.
 * Purpose: the only place the field worker is constructed, so pool.ts,
 * fieldJob.ts and world/materials stay testable in Node with mock workers.
 * Outputs: `createFieldPool()` (a one-worker pool) and `bakeFields()`, which
 * submits a bake and forwards its row-band progress.
 * Invariants: one worker - a bake is a single ~0.5 s pass per seed, not a
 * stream, and a second bake of the same seed cancels the first (same key).
 * How to change safely: the Vite `new URL(...)` pattern must stay literal, it
 * is what bundles the worker as a module worker. */
import { WorkerAdapter, WorkerPool } from './pool';
import { followGround, makeDemSet } from './demChannel';
import type { FieldBake, FieldProgress } from './fieldJob';
import type { DemSource } from '../world/dem/demMap';
import { realOn } from '../config/realism';

/** One worker for the material bake. `dem` is the elevation window,
 * installed as the worker's bootstrap message before any bake. */
export function createFieldPool(dem?: DemSource | null): WorkerPool<FieldBake, FieldProgress> {
  const pool = new WorkerPool<FieldBake, FieldProgress>(
    () =>
      new WorkerAdapter(
        new Worker(new URL('./field.worker.ts', import.meta.url), { type: 'module' })
      ),
    1,
    dem ? makeDemSet(dem.bytes) : null
  );
  followGround(dem, (msg) => pool.broadcast(msg));
  return pool;
}

/** Start a bake. `onProgress` fires per row band while the worker runs, then the
 * promise resolves with the texture bytes (their buffer already transferred). */
export function bakeFields(
  pool: WorkerPool<FieldBake, FieldProgress>,
  seed: number,
  onProgress?: (p: FieldProgress) => void,
  centre: readonly [number, number] = [0, 0]
): Promise<FieldBake> {
  return pool.submit({
    type: 'field:bake',
    // RL0.1: the realism flag rides the request; a worker has no window.
    payload: { seed, real: realOn(), centre },
    key: `field:${seed}`,
    priority: 0,
    onProgress
  });
}
