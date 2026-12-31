/* r1cFrame.ts - frame loop for R1c after 4.10 step 2: A+B1 merged (id0 + depth in one
 * 'less' pass), B2 id peel, C compute. Timestamp slots per pass.
 */
import type { RtGpu, GpuTimer } from './gpu';
import type { R1cPipes } from './r1cMain';

export interface R1cResult { cull: number; id0: number; id1: number; C: number; total: number; samples: number }

/** One frame: merged id0 pass + id1 peel + compute. */
function frame(gpu: RtGpu, p: R1cPipes, timer: GpuTimer | null): void {
  const device = gpu.device;
  device.queue.writeBuffer(p.argsBuf, 0, new Uint32Array([36, 0, 0, 0, 0])); // reset indirect count
  device.queue.writeBuffer(p.chkBuf, 0, new Uint32Array([0, 0])); // reset correctness counters
  const enc = device.createCommandEncoder();

  // Cull: frustum + sub-pixel -> append visible plant ids, write indirect instanceCount.
  const cd0: GPUComputePassDescriptor = {};
  if (timer) cd0.timestampWrites = timer.slot('cull');
  const cu = enc.beginComputePass(cd0);
  cu.setPipeline(p.pipeCull); cu.setBindGroup(0, p.bgCull);
  cu.dispatchWorkgroups(Math.ceil(p.n / 64)); cu.end();

  // Merged pass: id0 (r32uint) + depthA, single 'less' test keeps the nearest box id.
  const d0: GPURenderPassDescriptor = {
    colorAttachments: [{ view: p.id0.createView(), clearValue: { r: 0xffffffff, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
    depthStencilAttachment: { view: p.depthA.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
  };
  if (timer) d0.timestampWrites = timer.slot('id0');
  const p0 = enc.beginRenderPass(d0);
  p0.setPipeline(p.pipeId0); p0.setBindGroup(0, p.bgPeel); p0.setVertexBuffer(0, p.vbuf);
  p0.setIndexBuffer(p.ibuf, 'uint16'); p0.drawIndexedIndirect(p.argsBuf, 0); p0.end();

  // id1: second depth buffer, discard fragments in front of / equal to depthA.
  const d1: GPURenderPassDescriptor = {
    colorAttachments: [{ view: p.id1.createView(), clearValue: { r: 0xffffffff, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
    depthStencilAttachment: { view: p.depthB.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
  };
  if (timer) d1.timestampWrites = timer.slot('id1');
  const p1 = enc.beginRenderPass(d1);
  p1.setPipeline(p.pipeId1); p1.setBindGroup(0, p.bgId1); p1.setVertexBuffer(0, p.vbuf);
  p1.setIndexBuffer(p.ibuf, 'uint16'); p1.drawIndexedIndirect(p.argsBuf, 0); p1.end();

  const cd: GPUComputePassDescriptor = {};
  if (timer) cd.timestampWrites = timer.slot('C');
  const c = enc.beginComputePass(cd);
  c.setPipeline(p.pipeCompute); c.setBindGroup(0, p.bgCompute);
  c.dispatchWorkgroups(Math.ceil(p.w / 8), Math.ceil(p.h / 8)); c.end();
  if (timer) timer.resolve(enc);
  device.queue.submit([enc.finish()]);
}

export async function runFrames(gpu: RtGpu, p: R1cPipes, warm: number, frames: number): Promise<R1cResult> {
  const timer = p.timer;
  const acc = { cull: [] as number[], id0: [] as number[], id1: [] as number[], C: [] as number[] };
  const m = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)]! : 0; };
  for (let f = 0; f < warm; f++) frame(gpu, p, null);
  for (let f = 0; f < frames; f++) {
    frame(gpu, p, timer);
    if (timer) {
      const ms = await timer.collect();
      if (ms) for (const k of ['cull', 'id0', 'id1', 'C'] as const) if (ms[k] !== undefined) acc[k].push(ms[k]!);
    }
  }
  const cull = m(acc.cull), id0 = m(acc.id0), id1 = m(acc.id1), C = m(acc.C);
  return { cull, id0, id1, C, total: cull + id0 + id1 + C, samples: acc.id0.length };
}
