/* terrain.worker.ts - worker entry: message plumbing around terrainJob.computeChunk.
 * Purpose: answer `chunk:request`; all real work lives in terrainJob.ts
 * (Node-testable); workerHost.ts owns the dem:set bootstrap and the envelope.
 * One HeightV1 instance per worker is reused across requests; it is re-created
 * when the seed changes or a `dem:set` window arrives.
 * Inputs: `{ id, type: 'chunk:request', payload: ChunkRequest }`.
 * Outputs: `{ id, ok: true, payload: ChunkResult }` with the height and normal
 * buffers transferred, or `{ id, ok: false, message: 'aborted' }` if the bake
 * stops early (pool.ts frees the slot on either).
 * Invariants: every received id gets exactly one response; buffers are
 * transferred, never copied.
 * How to change safely: keep the job type and payload shape in sync with
 * pool.ts; never import three.js or DOM APIs here. */
import type { HeightV1 } from '../world/height/height';
import { createHeightField } from '../world/height/createField';
import { fail, reply, startWorker } from './workerHost';
import { computeChunk, type ChunkRequest } from './terrainJob';

let seed = -1;
let height: HeightV1 | null = null;

startWorker({
  type: 'chunk:request',
  onDemSet() {
    height = null; // the window changed the ground: rebuild on the next chunk
  },
  run(msg, dem) {
    const req = msg.payload as ChunkRequest;
    if (seed !== req.seed || !height) {
      seed = req.seed;
      height = createHeightField(seed, dem);
    }
    const res = computeChunk(req, height, () => false);
    if (!res) {
      fail(msg.id, 'aborted');
      return;
    }
    res.at = dem?.at;
    reply(msg.id, res, [
      res.height.buffer,
      res.heightParent.buffer,
      res.normals[0]!.buffer,
      res.normals[1]!.buffer,
      res.normals[2]!.buffer
    ]);
  }
});
