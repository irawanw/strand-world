/* scBarkAtlas.worker.ts - worker entry: bake ONE tree's bark atlas (OAK2-SC2b).
 * Purpose: the bake is ~1.3 M texels of cellular noise; it must not stall the lab's first frame, and
 * the brief wants the bake time measured where it happens.
 * Inputs: one `bark:scAtlas` message whose payload is the compact `SCBakeRequest` (the row, the
 *   chain rectangles and the skeleton's position/parent/radius - not the whole grow result).
 * Outputs: the four RGBA8 buffers, transferred not copied, plus `bakeMs` measured inside the worker.
 * Invariants: three lines of logic; the pattern itself lives in scBarkPattern.ts so a Node test can
 *   call it without a worker. */
import { reply, startWorker } from '../../workers/workerHost';
import { bakeSCBarkMaps, type SCBakeSource } from './scBarkPattern';
import type { OakBarkSc } from '../../config/oakBark';
import type { SCBarkChain } from './scBarkAtlas';

/** What the main thread sends: enough to rebuild the frames and walk the chains, nothing else. */
export interface SCBakeRequest {
  row: OakBarkSc;
  heightM: number;
  src: SCBakeSource;
  atlas: { w: number; h: number; plain: SCBarkChain; chains: SCBarkChain[]; patterned: number };
}

startWorker({
  type: 'bark:scAtlas',
  run(msg) {
    const p = msg.payload as SCBakeRequest;
    const bake = bakeSCBarkMaps(p.src, p.atlas, p.heightM, p.row);
    reply(msg.id, { ...bake }, [bake.albedo.buffer, bake.normal.buffer, bake.rough.buffer, bake.ao.buffer]);
  }
});
