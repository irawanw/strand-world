/* barkBake.worker.ts - worker entry: bake the lab's oak bark ONCE (OAK1-L4).
 * Purpose: the brief forbids live procedural noise in shaders (F3: 5.5 ms), so the
 *   furrow/plate/lichen field is generated here, off the main thread, into typed
 *   arrays, and the shader keeps only the four texture fetches it already had.
 * Inputs: one `bark:bake` message whose payload is the whole `OakBarkBake` row
 *   (config/barkOak.ts) - the baker holds no constants of its own.
 * Outputs: one reply carrying albedo/normal/rough/AO as RGBA8 buffers (transferred,
 *   never copied) plus `workerMs`, the bake time measured INSIDE the worker, which is
 *   the number the step reports.
 * Invariants: pure function call, so the same row gives the same bytes every run; the
 *   worker never imports three.js (barkBake.ts has no render dependency at all).
 * How to change safely: this file stays three lines of logic - new knobs go in the row,
 *   new pattern code in barkBake.ts (Node-testable), texture building in
 *   barkBakeTextures.ts. */
import { reply, startWorker } from '../../workers/workerHost';
import { bakeBarkMaps } from './barkBake';
import type { OakBarkBake } from '../../config/barkOak';

startWorker({
  type: 'bark:bake',
  run(msg) {
    const row = msg.payload as OakBarkBake;
    const t0 = performance.now();
    const maps = bakeBarkMaps(row);
    const workerMs = performance.now() - t0;
    reply(msg.id, { workerMs, size: row.size, ...maps }, [
      maps.albedo.buffer, maps.normal.buffer, maps.rough.buffer, maps.ao.buffer
    ]);
  }
});
