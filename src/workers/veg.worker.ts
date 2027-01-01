/* veg.worker.ts - worker entry: ground-cover placement (CPU1.4). Speaks the
 * pool.ts envelope for one message type, `veg:cells`, whose payload carries the
 * FULL `VegInit` alongside the requested cells: the pool dispatches any queued
 * task to any idle slot, so every message must be able to (idempotently) build
 * the kind it asks about. All real work lives in vegJob.ts (Node-testable);
 * workerHost.ts owns the dem:set bootstrap and the envelope.
 * Invariants: every received id gets exactly one response; the result buffers
 * are transferred, never copied; a `dem:set` window installs the same elevation
 * the main thread uses, so placement is bit-identical.
 * How to change safely: keep the job type and payload shape in sync with
 * pool.ts; never import three.js or DOM APIs here. */
import { fail, reply, startWorker } from './workerHost';
import { VegJob, type VegCellsResult, type VegInit, type VegKind } from './vegJob';

let job: VegJob | null = null, last: VegInit | null = null;

startWorker({
  type: 'veg:cells',
  onDemSet() {
    job = null; // the window changed the ground: rebuild everything
  },
  run(msg, dem) {
    if (!job) { job = new VegJob(dem); if (last) job.init(last); }
    const { init, kind, keys } = msg.payload as {
      init?: VegInit;
      kind?: VegKind;
      keys?: Int32Array;
    };
    try {
      if (init) { last = init; job.init(init); }
      const res: VegCellsResult = job.cells(kind!, keys!);
      reply(msg.id, res, [res.keys.buffer, res.offsets.buffer, res.data.buffer]);
    } catch (e) {
      fail(msg.id, e instanceof Error ? e.message : String(e));
    }
  }
});
