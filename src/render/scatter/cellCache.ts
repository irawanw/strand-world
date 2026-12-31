/* cellCache.ts - the per-stream cell cache: one generated record set per cell,
 * plus the worker round-trip bookkeeping (pending marks, backpressure, counters).
 *
 * Purpose: `plan` (cellPlanner.ts) asks for a cell; on a miss it may generate it
 * synchronously or mark it PENDING and hand it to the veg worker. This module owns
 * that state and the rules that keep it consistent; the stream owns drawing.
 * Outputs: `get` returns undefined (never seen), PENDING (worker owns it),
 * EMPTY_CELL (generated, nothing there) or the packed record bytes.
 * Invariants:
 * - A cell is generated at most once per (seed, cellM, resampleGen) and cached,
 *   including EMPTY cells as one shared zero-length record. Without that, bare
 *   country re-sampled its height field on every rebuild, the ring walk never
 *   finished, and `streaming` never cleared (which stalls the shot harness).
 * - Cell keys bias both digits non-negative so `keyOf`/`evict` are exact inverses
 *   for |ix|, |iz| < 2^21 and stay exact doubles (< 2^44). The signed version
 *   (`ix * RADIX + iz`) silently borrows when iz < 0 and evicts the world.
 * - A reply lands only on a cell still PENDING (identity-compared); an eviction
 *   that dropped the entry mid-flight counts as a drop and the plan re-requests.
 *   Same key => identical bytes either way: the generator is keyed by
 *   (seed, ix, iz), never by call order.
 * How to change safely: `localOnly` is the worker-failure fallback - a cell there
 *   is generated on the main thread on its next miss; clearing it without a
 *   re-queue path makes a broken worker hang the near ring forever. */
import { I_BIRTH, INSTANCE_STRIDE } from '../../world/scatter/scatter';
import { U } from '../shared/uniforms';

export const KEY_BIAS = 2097152;
export const KEY_RADIX = 4194304;
export const keyOf = (ix: number, iz: number): number =>
  (ix + KEY_BIAS) * KEY_RADIX + (iz + KEY_BIAS);
export const EMPTY_CELL: Float32Array = new Float32Array(0);
/** A cell handed to the veg worker and not yet returned. Identity-compared;
 * `ingest`/`requeue` only act on cells still marked with it. */
export const PENDING: Float32Array = new Float32Array(0);

/** Stamp a landing cell's records with the arrival clock (scatter.ts I_BIRTH).
 * Both doors call this - worker `ingest` and the synchronous near ring in
 * cellPlanner - so lib/vegReveal.glsl ramps `keep` from the landing time and a
 * late arrival dithers in over `uRevealS` instead of appearing at full strength. */
export function stampBirth(rec: Float32Array): void {
  for (let o = I_BIRTH; o < rec.length; o += INSTANCE_STRIDE) rec[o] = U.uTime.value;
}

export class CellCache {
  readonly cells = new Map<number, Float32Array>();
  /** cells requested from the worker and not yet answered (backpressure). */
  outstanding = 0;
  /** lifetime counters for the harness: requested / requeued / dropped
   * (a reply whose cell was evicted mid-flight) / cells still PENDING. */
  requestedTotal = 0;
  requeuedTotal = 0;
  droppedTotal = 0;
  pendingCount = 0;
  /** Cells the worker failed on: generated locally on their next miss. */
  private readonly localOnly = new Set<number>();

  get(key: number): Float32Array | undefined {
    return this.cells.get(key);
  }

  /** The worker owns this cell now: it draws empty until `ingest` lands it. */
  markPending(ix: number, iz: number): void {
    this.cells.set(keyOf(ix, iz), PENDING);
    this.pendingCount++;
  }

  wantsLocal(key: number): boolean {
    return this.localOnly.has(key);
  }

  /** A synchronous generation happened: the fallback mark has served its purpose. */
  markLocalDone(key: number): void {
    this.localOnly.delete(key);
  }

  /** Land worker-generated cells: fills cells still PENDING, in the request
   * order the worker echoed. */
  ingest(keys: Int32Array, offsets: Uint32Array, data: Float32Array): void {
    for (let c = 0; c < keys.length / 2; c++) {
      const key = keyOf(keys[c * 2]!, keys[c * 2 + 1]!);
      if (this.cells.get(key) === PENDING) {
        const a = offsets[c]! * INSTANCE_STRIDE;
        const b = offsets[c + 1]! * INSTANCE_STRIDE;
        const rec = b > a ? data.slice(a, b) : EMPTY_CELL;
        stampBirth(rec); // the arrival reveal, see `stampBirth`
        this.cells.set(key, rec);
        this.pendingCount--;
      } else {
        this.droppedTotal++; // the cell was evicted while the task flew
      }
    }
    this.outstanding = Math.max(0, this.outstanding - keys.length / 2);
  }

  /** Worker failed: drop the PENDING marks so the next plan generates those
   * cells locally instead of waiting forever. */
  requeue(keys: Int32Array): void {
    for (let c = 0; c < keys.length / 2; c++) {
      const key = keyOf(keys[c * 2]!, keys[c * 2 + 1]!);
      this.requeuedTotal++;
      if (this.cells.get(key) === PENDING) {
        this.cells.delete(key);
        this.pendingCount--;
        this.localOnly.add(key); // the worker just failed: main generates it next
      }
    }
    this.outstanding = Math.max(0, this.outstanding - keys.length / 2);
  }

  /** Drop cached cells the camera has left behind (plus one ring of margin, so
   * turning around does not regenerate the world). */
  evict(camX: number, camZ: number, cellM: number, drawM: number): void {
    const keep = (drawM + cellM * 2) ** 2;
    for (const key of this.cells.keys()) {
      const ix = Math.floor(key / KEY_RADIX) - KEY_BIAS;
      const iz = (key % KEY_RADIX) - KEY_BIAS;
      const dx = (ix + 0.5) * cellM - camX;
      const dz = (iz + 0.5) * cellM - camZ;
      if (dx * dx + dz * dz > keep) {
        if (this.cells.get(key) === PENDING) this.pendingCount--;
        this.cells.delete(key);
      }
    }
  }

  /** A new grid or a new resample generation: every cached cell was built on
   * the old one. Old worker replies now land as drops; `outstanding` drains them. */
  clear(): void {
    this.cells.clear();
    this.pendingCount = 0;
  }

  dispose(): void {
    this.cells.clear();
    this.localOnly.clear();
  }
}
