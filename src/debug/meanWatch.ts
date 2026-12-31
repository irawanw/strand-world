/* meanWatch.ts - CPU1 diagnostic (bench-only): WHO moves the ground layer means.
 * Purpose: the grass field drops every cached patch whenever the sum of the layer
 * means moves (grassSystem.ts `meansKey`); after boot the means must be constant,
 * so any flight-time resample has a writer to name. This records every write to the
 * `U.uMatAvgCol` slot WITH ITS STACK, so grassSystem's 1 Hz per-layer delta log can
 * print the last writer (an IN-PLACE mutation of the Vector4s shows as deltas with
 * `slotWrites` unchanged).
 * Inputs: `U` (render/shared/uniforms). Outputs: `meanWrites()`. Install: App.ts
 * ONLY when `config.bench`.
 * Invariants: zero cost outside bench; the getter returns the exact object a writer
 * stored (no copy, no identity change).
 * How to change safely: keep the property `configurable`; this is throwaway
 * instrumentation - delete the module and its App.ts call once CPU1 lands the
 * per-layer invalidation and the flight resamples read 0/s. */
import { U } from '../render/shared/uniforms';

let writes = 0;
let lastStack = 'none';
let installed = false;

export function installMeanWatch(): void {
  if (installed) return;
  installed = true;
  const slot = U.uMatAvgCol as { value: unknown };
  let cur = slot.value;
  Object.defineProperty(slot, 'value', {
    configurable: true,
    get: () => cur,
    set: (v: unknown) => {
      writes++;
      // The write's own stack: `Error.stack` is a V8 getter; one allocation per
      // pack publish (a handful per boot), never per frame.
      lastStack = new Error('uMatAvgCol write').stack ?? '?';
      cur = v;
    }
  });
}

/** Slot writes so far + the stack of the last one ('none' before any). */
export function meanWrites(): { writes: number; lastStack: string } {
  return { writes, lastStack };
}
