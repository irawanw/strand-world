/* liveGround.ts - the one ground every reader on the page holds, whose window can move under them.
 * Purpose: height fields are built once at boot over a DemMap; this DemMap keeps its identity and swaps
 *   what is behind it, so nothing has to be rebuilt when the player walks out of the first window.
 * Inputs: decoded parts + their packed bytes (workers/ground.worker.ts). Outputs: LiveGround (a DemSource).
 * Invariants: two windows agree where both reach (groundWindow.ts), so the order in which the page and each
 *   worker swap does not matter. Sinks are called apart in time: every one costs a worker a decode.
 * How to change safely: a new worker that reads heights needs followGround (workers/demChannel.ts). */
import type { DemMap, DemSource } from '../dem/demMap';
import { groundOf, type Centre, type GroundParts } from './groundWindow';

/** Pause between two sinks, ms. */
const SINK_GAP_MS = 60;
/** Longest anyone waits for the far part of the first window, ms. */
const WHOLE_MS = 30_000;

export class LiveGround implements DemSource {
  bytes: Blob;
  at: Centre;
  wideAt: Centre;
  readonly map: DemMap;
  private now: DemMap;
  private readonly sinks: Array<(bytes: Blob) => void> = [];

  constructor(parts: GroundParts, bytes: Blob, readonly ms: number) {
    this.now = groundOf(parts);
    this.bytes = bytes; this.at = parts.at; this.wideAt = parts.wideAt;
    const live = (): DemMap => this.now;
    this.map = {
      get at() { return live().at!; }, get header() { return live().header; }, get n() { return live().n; }, get halfM() { return live().halfM; },
      get cellM() { return live().cellM; }, get level0M() { return live().level0M; }, get levels() { return live().levels; },
      get landFraction() { return live().landFraction; }, get land() { return live().land!; },
      sampleM: (x, z, cut) => this.now.sampleM(x, z, cut), depthM: (x, z) => this.now.depthM(x, z),
      outsideM: (x, z) => this.now.outsideM(x, z), weight: (x, z, b) => this.now.weight(x, z, b),
      drainageAt: (x, z) => this.now.drainageAt(x, z), gullyAt: (x, z) => this.now.gullyAt(x, z)
    };
  }

  /** Returns how to stop listening. */
  onSlide(sink: (bytes: Blob) => void): () => void {
    this.sinks.push(sink);
    return () => { const i = this.sinks.indexOf(sink); if (i >= 0) this.sinks.splice(i, 1); };
  }

  /** Settles once the whole window is finished (app/groundStream.ts brings the rest), or after WHOLE_MS. */
  whole(): Promise<void> {
    if (!this.at.cut) return Promise.resolve();
    return new Promise((ok) => { this.onWhole.push(ok); setTimeout(ok, WHOLE_MS); });
  }
  private onWhole: Array<() => void> = [];

  slide(parts: GroundParts, bytes: Blob): void {
    this.now = groundOf(parts);
    this.bytes = bytes; this.at = parts.at; this.wideAt = parts.wideAt;
    if (!parts.at.cut) for (const ok of this.onWhole.splice(0)) ok();
    this.sinks.forEach((s, k) => setTimeout(() => s(bytes), k * SINK_GAP_MS));
  }
}
