/* macroPool.ts - browser glue for the macro worker.
 * Purpose: the only place the macro worker is constructed, so pool.ts,
 * macroJob.ts and world/macro stay testable in Node with mock workers.
 * Outputs: `createMacroPool()` (a one-worker pool) and `bakeMacroMap()`, which
 * submits a bake and forwards its row-band progress to the caller (the loading
 * screen).
 * Invariants: one worker - a bake is a single ~0.4 s pass per seed, not a
 * stream, and a second bake of the same seed cancels the first (same key).
 * How to change safely: the Vite `new URL(...)` pattern must stay literal, it
 * is what bundles the worker as a module worker. */
import { WorkerAdapter, WorkerPool } from './pool';
import { followGround, makeDemSet } from './demChannel';
import type { MacroBake, MacroProgress } from './macroJob';
import type { DemSource } from '../world/dem/demMap';

/** One worker for the macro bake. `dem` is the elevation window: it
 * goes to the worker as its bootstrap message, once, before any bake. */
export function createMacroPool(dem?: DemSource | null): WorkerPool<MacroBake, MacroProgress> {
  const pool = new WorkerPool<MacroBake, MacroProgress>(
    () =>
      new WorkerAdapter(
        new Worker(new URL('./macro.worker.ts', import.meta.url), { type: 'module' })
      ),
    1,
    dem ? makeDemSet(dem.bytes) : null
  );
  followGround(dem, (msg) => pool.broadcast(msg));
  return pool;
}

/** Start a bake. `onProgress` fires per row band while the worker runs, then
 * the promise resolves with the field (its buffer already transferred). */
export function bakeMacroMap(
  pool: WorkerPool<MacroBake, MacroProgress>,
  seed: number,
  n?: number,
  onProgress?: (p: MacroProgress) => void
): Promise<MacroBake> {
  return pool.submit({
    type: 'macro:build',
    payload: { seed, n },
    key: `macro:${seed}`,
    priority: 0,
    onProgress
  });
}
