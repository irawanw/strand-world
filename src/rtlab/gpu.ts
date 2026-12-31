/* gpu.ts - WebGPU device init with the high limits a million-plant BVH needs (T35),
 * and the per-pass timestamp timer (§2.2 of the RT playbook).
 *
 * Inputs: the canvas. Outputs: {adapter, device, ctx, format, hasTs, info, mem}.
 * Invariants: requestAdapter retries (the first after load can be null); timestamp-query is
 * optional (hasTs=false -> no timing, report "no timestamps" instead of 0). The timer uses
 * ONE read buffer and is awaited every measured frame by the caller, so every measured
 * frame yields one sample (no silent drops). gpuBytes tracks our own allocations.
 */
export async function initGpu(canvas: HTMLCanvasElement) {
  if (!navigator.gpu) throw new Error('no navigator.gpu (WebGPU off: check chrome flags, T39)');
  // The FIRST requestAdapter() after page load can return null while Chrome brings Dawn
  // up (wg_probe.mjs trap 2): retry a few times before declaring no adapter.
  let adapter: GPUAdapter | null = null;
  for (let i = 0; i < 10 && !adapter; i++) {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
      .catch(() => null) ?? await navigator.gpu.requestAdapter().catch(() => null);
    if (!adapter) await new Promise((r) => setTimeout(r, 250));
  }
  if (!adapter) throw new Error('no WebGPU adapter (navigator.gpu=' + typeof navigator.gpu + ', secure=' + isSecureContext + '). On Linux Chrome, launch with --enable-unsafe-webgpu');
  const hasTs = adapter.features.has('timestamp-query');
  let device: GPUDevice;
  try {
    device = await adapter.requestDevice({
      // indirect-first-instance: SI raster hero draws each (tree, mesh) group from its own culled
      // range via drawIndexedIndirect firstInstance (optional; only requested when available).
      requiredFeatures: [...(hasTs ? ['timestamp-query'] : []),
        ...(adapter.features.has('indirect-first-instance') ? ['indirect-first-instance'] : [])] as GPUFeatureName[],
      requiredLimits: {
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxBufferSize: adapter.limits.maxBufferSize,
        maxComputeWorkgroupStorageSize: adapter.limits.maxComputeWorkgroupStorageSize,
        maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage
      }
    });
  } catch (err) {
    throw new Error('WebGPU device request failed: ' + String((err as Error)?.message || err), { cause: err });
  }
  device.lost.then((i) => console.error('[RT] device lost', i.reason, i.message));
  device.addEventListener('uncapturederror', (e) => console.error('[RT] GPU error', (e as GPUUncapturedErrorEvent).error.message));
  const ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const info = {
    vendor: adapter.info.vendor, arch: adapter.info.architecture, device: adapter.info.device,
    features: [...adapter.features],
    limits: Object.fromEntries(Object.entries(adapter.limits as unknown as Record<string, number>))
  };
  return { adapter, device, ctx, format, hasTs, info, mem: { gpuBytes: 0 } };
}

export type RtGpu = Awaited<ReturnType<typeof initGpu>>;

/** One query pair per pass. The caller must await collect() before the next resolve. */
export class GpuTimer {
  private qs: GPUQuerySet;
  private res: GPUBuffer;
  /** C0.11: 3-buffer ring so a frame never waits for its own timestamp readback. */
  private reads: GPUBuffer[] = [];
  private names: string[][] = [];
  private state: ('free' | 'pending' | 'mapping')[] = [];
  private widx = 0;
  private waits: Promise<void>[] = [];
  lastError = '';
  constructor(private device: GPUDevice, private max = 16) {
    this.qs = device.createQuerySet({ type: 'timestamp', count: max * 2 });
    this.res = device.createBuffer({ size: max * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    for (let i = 0; i < 3; i++) {
      this.reads.push(device.createBuffer({ size: max * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      this.names.push([]); this.state.push('free');
    }
  }
  /** Pass as `timestampWrites` in beginComputePass / beginRenderPass. */
  slot(name: string): GPUComputePassTimestampWrites {
    const i = this.names[this.widx]!.length;
    this.names[this.widx]!.push(name);
    return { querySet: this.qs, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };
  }
  resolve(enc: GPUCommandEncoder): void {
    const n = this.names[this.widx]!.length * 2;
    if (n === 0 || this.state[this.widx] !== 'free') return;
    enc.resolveQuerySet(this.qs, 0, n, this.res, 0);
    enc.copyBufferToBuffer(this.res, 0, this.reads[this.widx]!, 0, n * 8);
    this.state[this.widx] = 'pending';
    this.widx = (this.widx + 1) % 3;
  }
  private decode(slot: number): Record<string, number> {
    const buf = this.reads[slot]!;
    const t = new BigUint64Array(buf.getMappedRange().slice(0));
    buf.unmap();
    const out: Record<string, number> = {};
    this.names[slot]!.forEach((nm, i) => { out[nm] = Number(t[i * 2 + 1]! - t[i * 2]!) / 1e6; });
    this.names[slot] = []; this.state[slot] = 'free';
    return out;
  }
  /** C0.11: kick off any pending readbacks; results arrive via cb 1-2 frames later. Never awaited. */
  poll(cb: (m: Record<string, number>) => void): void {
    for (let i = 0; i < 3; i++) {
      if (this.state[i] !== 'pending') continue;
      this.state[i] = 'mapping';
      this.waits[i] = this.reads[i]!.mapAsync(GPUMapMode.READ).then(() => cb(this.decode(i))).catch(() => { this.state[i] = 'free'; });
    }
  }
  /** C0.11: backpressure - await the oldest readback only when all 3 slots are busy. */
  async throttle(): Promise<void> {
    if (this.state.some((v) => v === 'free')) return;
    const w = this.waits.find((v) => v !== undefined);
    if (w) await w;
  }
  /** Synchronous readback for the plate path only. */
  async collect(): Promise<Record<string, number>> {
    for (let i = 0; i < 3; i++) {
      if (this.state[i] !== 'pending') continue;
      await this.reads[i]!.mapAsync(GPUMapMode.READ);
      return this.decode(i);
    }
    return {};
  }
}
