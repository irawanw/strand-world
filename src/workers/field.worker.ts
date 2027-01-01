/* field.worker.ts - worker entry: message plumbing around fieldJob.runFieldJob.
 * Purpose: answer `field:bake` so the bake of the moisture/canopy texture never
 * touches the main thread. All real work lives in fieldJob.ts / world/materials
 * (Node-testable); workerHost.ts owns the dem:set bootstrap and the envelope.
 * Inputs: `{ id, type: 'field:bake', payload: FieldRequest }`.
 * Outputs: `$progress` `{ rowsDone, n }` (every PROGRESS_ROWS rows and the
 * final row), then `{ id, ok: true, payload: FieldBake }` with the RGBA8 buffer
 * transferred.
 * Invariants: exactly one response per id; `$cancel` is ignored - the bake is
 * one synchronous pass and a stale result is dropped pool-side.
 * How to change safely: keep the job type and payload shape in sync with
 * pool.ts; never import three.js or DOM APIs here. */
import { progress, reply, startWorker } from './workerHost';
import { runFieldJob, type FieldProgress, type FieldRequest } from './fieldJob';

/** Rows per progress message: 1024/32 = 32 messages per bake. */
const PROGRESS_ROWS = 32;

startWorker({
  type: 'field:bake',
  run(msg, dem) {
    const t0 = performance.now();
    const bake = runFieldJob(
      msg.payload as FieldRequest,
      (p: FieldProgress) => {
        if (p.rowsDone % PROGRESS_ROWS === 0 || p.rowsDone === p.n) progress(msg.id, p);
      },
      dem
    );
    reply(msg.id, { ...bake, ms: performance.now() - t0 }, [bake.data.buffer, bake.normals.buffer]);
  }
});
