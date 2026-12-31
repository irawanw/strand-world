// legacyAccum.ts - S4: the taa=0 path, kept as-is for the old P2-P4 gates. It accumulates raw HDR
// in bAcc, maps the centre/corner texels and tonemaps the plate via the caller's tonemap callback.
// Deliberately unchanged behavior - do not 'modernise' this branch.

export interface LegacyOptions {
  device: GPUDevice;
  globals: () => Float32Array;
  bufferG: GPUBuffer;
  pipe: GPUComputePipeline;
  bg: GPUBindGroup;
  accBuf: GPUBuffer;
  width: number; height: number;
  frames: number;
  debug: number;
  aoRays: number;
  say: (s: string) => void;
  result: Record<string, unknown>;
  tonemap: (hdr: Float32Array, count: number) => string;
}

export async function runLegacyAsync(o: LegacyOptions): Promise<{ plate: string; hdrCenter: number[]; hdrCorner: number[] }> {
  const d = o.device;
  for (let f = 0; f < o.frames; f++) {
    const gg = o.globals();
    new Uint32Array(gg.buffer).set([f, o.debug, f, o.aoRays], 6 * 4);
    d.queue.writeBuffer(o.bufferG, 0, gg.buffer as ArrayBuffer);
    const enc = d.createCommandEncoder(), cp = enc.beginComputePass();
    cp.setPipeline(o.pipe); cp.setBindGroup(0, o.bg);
    cp.dispatchWorkgroups(Math.ceil(o.width / 8), Math.ceil(o.height / 8)); cp.end();
    d.queue.submit([enc.finish()]);
    o.say(`frame ${f} submitted`);
  }
  const bytes = o.width * o.height * 16;
  const rb = d.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = d.createCommandEncoder();
  e.copyBufferToBuffer(o.accBuf, 0, rb, 0, bytes);
  d.queue.submit([e.finish()]);
  o.say('mapping…');
  await rb.mapAsync(GPUMapMode.READ);
  const hdr = new Float32Array(rb.getMappedRange().slice(0)); rb.unmap();
  const center = (Math.floor(o.height / 2) * o.width + Math.floor(o.width / 2)) * 4;
  const hdrCenter = [hdr[center]!, hdr[center + 1]!, hdr[center + 2]!, hdr[center + 3]!];
  const hdrCorner = [hdr[0]!, hdr[1]!, hdr[2]!, hdr[3]!];
  let m0 = 0, m1 = 0, m2 = 0;
  for (let k = 0; k < hdr.length; k += 4) { m0 += hdr[k]!; m1 += hdr[k + 1]!; m2 += hdr[k + 2]!; }
  const np = hdr.length / 4 * o.frames;
  o.result.hdrMean = [m0 / np, m1 / np, m2 / np];
  return { plate: o.tonemap(hdr, o.frames), hdrCenter, hdrCorner };
}
