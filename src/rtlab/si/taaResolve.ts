// taaResolve.ts - S3: the two post passes (TAA resolve -> CAS sharpen) and the plate readback.
// ONE implementation is used by the plate finish() and by the live frame loop, so the two cannot
// drift. Both dispatch on the display resolution; the readback unpads each scanline.

export interface TaaResources {
  device: GPUDevice;
  width: number; height: number;
  resolvePipe: GPUComputePipeline;
  sharpenPipe: GPUComputePipeline;
  dispTex: GPUTexture;
  finalTex: GPUTexture;
  resolveCfg: GPUBuffer;
  sharpenCfg: GPUBuffer;
}

/** Dispatch resolve (from one history view) then CAS into finalTex. */
export function resolveAndSharpen(o: TaaResources, enc: GPUCommandEncoder, src: GPUTextureView,
  twResolve?: GPURenderPassTimestampWrites, twSharpen?: GPURenderPassTimestampWrites): void {
  const d = o.device;
  const bgr = d.createBindGroup({ layout: o.resolvePipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: src },
    { binding: 1, resource: o.dispTex.createView() },
    { binding: 2, resource: { buffer: o.resolveCfg } }] });
  const c2 = enc.beginComputePass(twResolve ? { timestampWrites: twResolve } : {});
  c2.setPipeline(o.resolvePipe); c2.setBindGroup(0, bgr);
  c2.dispatchWorkgroups(Math.ceil(o.width / 8), Math.ceil(o.height / 8)); c2.end();
  const bgs = d.createBindGroup({ layout: o.sharpenPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: o.dispTex.createView() },
    { binding: 1, resource: o.finalTex.createView() },
    { binding: 2, resource: { buffer: o.sharpenCfg } }] });
  const c3 = enc.beginComputePass(twSharpen ? { timestampWrites: twSharpen } : {});
  c3.setPipeline(o.sharpenPipe); c3.setBindGroup(0, bgs);
  c3.dispatchWorkgroups(Math.ceil(o.width / 8), Math.ceil(o.height / 8)); c3.end();
}

/** Copy finalTex out, strip row padding, return base64 PNG pixels. */
export async function readPlate(o: TaaResources, enc: GPUCommandEncoder): Promise<string> {
  const d = o.device, W = o.width, H = o.height;
  const bpr = Math.ceil(W * 4 / 256) * 256;
  const rb = d.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  enc.copyTextureToBuffer({ texture: o.finalTex }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: H }, [W, H]);
  d.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const raw = new Uint8Array(rb.getMappedRange().slice(0)); rb.unmap();
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) out.set(raw.subarray(y * bpr, y * bpr + W * 4), y * W * 4);
  let s = ''; for (let i = 0; i < out.length; i++) s += String.fromCharCode(out[i]!);
  return btoa(s);
}
