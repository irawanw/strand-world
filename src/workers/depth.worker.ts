/* depth.worker.ts - worker entry: the sea's depth window.
 * Purpose: answer `depth:bake` so the 65 k-sample `seaLevel - heightAt` bake
 * never touches the render loop. All real work lives in depthJob.ts /
 * world/depth (Node-testable); workerHost.ts owns the dem:set bootstrap and the
 * envelope.
 * Inputs: `{ id, type: 'depth:bake', payload: DepthRequest }`.
 * Outputs: `{ id, ok: true, payload: DepthBake }` with the float32 buffer
 * transferred. No progress messages: one bake is one short synchronous pass.
 * Invariants: exactly one response per id; `$cancel` is ignored (the pool drops
 * a stale result by key).
 * How to change safely: keep the job type and payload shape in sync with
 * pool.ts; never import three.js or DOM APIs here. */
import { reply, startWorker } from './workerHost';
import { runDepthJob, type DepthRequest } from './depthJob';

startWorker({
  type: 'depth:bake',
  run(msg, dem) {
    const t0 = performance.now();
    const bake = runDepthJob(msg.payload as DepthRequest, dem);
    reply(msg.id, { ...bake, ms: performance.now() - t0 }, [bake.data.buffer]);
  }
});
