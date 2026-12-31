/* macro.worker.ts - worker entry: message plumbing around macroJob.runMacroJob.
 * Purpose: answer `macro:build`, streaming `$progress` (row bands) before the
 * single response. All real work lives in macroJob.ts / world/macro
 * (Node-testable); workerHost.ts owns the dem:set bootstrap and the envelope.
 * Inputs: `{ id, type: 'macro:build', payload: MacroRequest }`.
 * Outputs: `$progress` `{ rowsDone, n }` (every PROGRESS_ROWS rows, then the
 * final row), then `{ id, ok: true, payload: MacroBake }` with the height
 * buffer transferred.
 * Invariants: exactly one response per id; `$cancel` is ignored (the bake is
 * one synchronous ~0.4 s pass - see macroJob.ts), so the pool frees the slot as
 * soon as it finishes and a cancelled id's response is dropped pool-side.
 * How to change safely: keep the job type and payload shape in sync with
 * pool.ts; never import three.js or DOM APIs here. */
import { progress, reply, startWorker } from './workerHost';
import { runMacroJob, type MacroProgress, type MacroRequest } from './macroJob';

/** Rows per progress message: 1024/32 = 32 messages per bake. */
const PROGRESS_ROWS = 32;

startWorker({
  type: 'macro:build',
  run(msg, dem) {
    const t0 = performance.now();
    const field = runMacroJob(
      msg.payload as MacroRequest,
      (p: MacroProgress) => {
        if (p.rowsDone % PROGRESS_ROWS === 0 || p.rowsDone === p.n) progress(msg.id, p);
      },
      dem
    );
    reply(msg.id, { ...field, ms: performance.now() - t0 }, [field.heights.buffer]);
  }
});
