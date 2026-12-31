/* gpuPassTimer.ts - GPU ms of one compute pass via WebGPU timestamp queries.
 * Purpose: the PLAYBOOK_CLOUD_SCREEN cost gates need the real GPU duration of
 * the screen/apply/map compute passes, not CPU submit time. One query set pair
 * per pass, resolved into a 16 B buffer and mapped asynchronously; while a
 * readback is in flight the next frame skips timestamp writes (same pattern the
 * planner measured with on the 3060).
 * Inputs: the GPUDevice (feature 'timestamp-query' must be enabled; three asks
 * for every adapter-supported feature). Outputs: mean() = rolling mean of the
 * last 30 samples in ms (0 when no sample landed / feature missing).
 * Invariants: resolve/copy are encoded in the SAME command encoder as the pass,
 * before queue.submit; afterSubmit() is called right after that submit; a
 * rejected mapAsync resets busy so timing recovers. How to change safely: one
 * timer per pass; never reuse a GPUQuerySet across two concurrently encoded
 * submits. */
const RING = 30;

export class GpuPassTimer {
  readonly enabled: boolean;
  private readonly device: GPUDevice;
  private readonly qs: GPUQuerySet | null = null;
  private readonly res: GPUBuffer | null = null;
  private readonly rb: GPUBuffer | null = null;
  private readonly ring: number[] = [];
  private busy = false;
  private wrote = false;
  private pending = false;

  constructor(device: GPUDevice) {
    this.device = device;
    this.enabled = device.features.has('timestamp-query');
    if (!this.enabled) return;
    this.qs = device.createQuerySet({ type: 'timestamp', count: 2 });
    this.res = device.createBuffer({
      size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC
    });
    this.rb = device.createBuffer({
      size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
    });
  }

  /** timestampWrites for the next compute pass, or null (disabled / readback busy). */
  writes(): GPUComputePassTimestampWrites | null {
    if (!this.enabled || this.busy) return null;
    this.wrote = true;
    return {
      querySet: this.qs!, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1
    };
  }

  /** Encode resolve + copy after the timestamped pass (no-op if not written). */
  encodeResolve(enc: GPUCommandEncoder): void {
    if (!this.wrote) return;
    this.wrote = false;
    enc.resolveQuerySet(this.qs!, 0, 2, this.res!, 0);
    enc.copyBufferToBuffer(this.res!, 0, this.rb!, 0, 16);
    this.pending = true;
  }

  /** Start the async readback after queue.submit (GPU work is already queued). */
  afterSubmit(): void {
    if (!this.pending || this.busy || !this.rb) return;
    this.pending = false;
    this.busy = true;
    const rb = this.rb;
    void rb.mapAsync(GPUMapMode.READ).then(() => {
      const v = new BigUint64Array(rb.getMappedRange().slice(0));
      rb.unmap();
      const ms = Number(v[1]! - v[0]!) / 1e6;
      if (Number.isFinite(ms) && ms >= 0) {
        this.ring.push(ms);
        if (this.ring.length > RING) this.ring.shift();
      }
      this.busy = false;
    }, () => {
      this.busy = false;
    });
  }

  /** Rolling mean of the last 30 measured passes in ms (0 before any sample). */
  mean(): number {
    if (this.ring.length === 0) return 0;
    let sum = 0;
    for (const x of this.ring) sum += x;
    return sum / this.ring.length;
  }

  /** Mean of the last `n` samples in ms (0 before any sample); the C4 row
   * budget reads the last 8 so it reacts faster than the 30-sample mean. */
  recentMean(n = 8): number {
    const k = Math.min(n, this.ring.length);
    if (k === 0) return 0;
    let sum = 0;
    for (let i = this.ring.length - k; i < this.ring.length; i++) sum += this.ring[i]!;
    return sum / k;
  }

  dispose(): void {
    this.res?.destroy();
    this.rb?.destroy();
    this.qs?.destroy();
  }
}
