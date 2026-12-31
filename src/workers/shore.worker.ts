/* shore.worker.ts - worker entry: the shore bake.
 * Purpose: answer `shore:bake` so the ~0.5 s of height sampling, Euclidean
 * distance transform and fast sweeping never touches the render loop. All real
 * work lives in shoreJob.ts / world/depth (Node-testable); workerHost.ts owns
 * the dem:set bootstrap and the envelope.
 * Inputs: `{ id, type: 'shore:bake', payload: ShoreRequest }`.
 * Outputs: `{ id, ok: true, payload: ShoreJobResult }` with both RGBA16F byte
 * buffers transferred (4 MB at 512 texels), or the same envelope with
 * `hasCoast: false` and no buffers. No progress messages: one bake is one short
 * synchronous pass.
 * Invariants: exactly one response per id; `$cancel` is ignored (the pool drops
 * a stale result by key). The transfer list must cover BOTH arrays.
 * How to change safely: keep the job type and payload shape in sync with
 * pool.ts; never import three.js or DOM APIs here. */
import { reply, startWorker } from './workerHost';
import { runShoreJob, type ShoreRequest } from './shoreJob';

startWorker({
  type: 'shore:bake',
  run(msg, dem) {
    const t0 = performance.now();
    const bake = runShoreJob(msg.payload as ShoreRequest, dem);
    const transfer = bake.shore && bake.travel ? [bake.shore.buffer, bake.travel.buffer] : [];
    reply(msg.id, { ...bake, ms: performance.now() - t0 }, transfer);
  }
});
