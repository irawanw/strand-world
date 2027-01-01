/* terrainPool.ts - browser-side factory for the terrain worker pool.
 * Purpose: the only file that touches the Worker constructor, so pool.ts and
 * terrainJob.ts stay testable in Node. Used by the terrain system and
 * the preview.
 * Invariants: worker count ≤ hardwareConcurrency-1 (leave the main thread a
 * core) and ≤ 8 (each worker holds a HeightV1 + scratch buffers).
 * How to change safely: the Vite `new URL(...)` pattern must stay literal —
 * it makes the worker bundle as a module worker. */
import { WorkerAdapter, WorkerPool } from './pool';
import { DECODE_GAP_MS, followGround, makeDemSet } from './demChannel';
import type { ChunkResult } from './terrainJob';
import type { DemSource } from '../world/dem/demMap';

/** `dem` is the elevation window: every slot gets the raw bytes as its
 * bootstrap message once, instead of a copy inside each chunk request (N slots
 * cost N x 2 MB of clone, which is why it is one message and not a payload field). */
export function createTerrainPool(dem?: DemSource | null): WorkerPool<ChunkResult> {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 4;
  const size = Math.max(2, Math.min(8, cores - 1));
  const pool = new WorkerPool<ChunkResult>(
    () =>
      new WorkerAdapter(
        new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' })
      ),
    size,
    dem ? makeDemSet(dem.bytes) : null
  );
  followGround(dem, (msg) => pool.broadcast(msg, DECODE_GAP_MS));
  return pool;
}
