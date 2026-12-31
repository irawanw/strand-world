/* passTimer.ts — the GPU-timing contract the App loop and the bench harness use.
 * Purpose: `?bench=1` prices the frame on whichever backend is running, so App must
 * not care which timer it holds. Two implementations answer it:
 * - `GpuTimer` (debug/gpuTimer.ts): WebGL2 `EXT_disjoint_timer_query_webgl2`, whose
 *   begin/end name each segment, so a system can price its own pass.
 * - `WebGpuFrameTimer` (debug/webgpuFrameTimer.ts): WebGPU timestamp queries, one
 *   pair per render context, so `main` is the whole GPU frame.
 * Invariants: `average()` returns ms per segment name; an EMPTY record means "no real
 * number", and `lostQueries()`/`available` say why. Nothing in the app may create a
 * GPU query outside `?bench=1`.
 * How to change safely: a new method belongs here only if BOTH backends can honour
 * it; a WebGL-only capability stays behind a `GpuTimer` type check at its call site. */

export interface PassTimer {
  /** false = the backend cannot answer queries here (the rows are then empty for a
   * reason that is not "it got cheaper") */
  readonly available: boolean;
  /** open a named segment (WebGL); a no-op where the backend times whole contexts */
  begin(name: string): void;
  end(): void;
  /** close a segment the frame left open */
  cancel(): void;
  /** one frame of GPU work was submitted */
  frame(): void;
  /** poll for landed results; returns the ms that landed since the last call */
  collect(): Record<string, number>;
  /** mean ms per segment name since the last reset */
  average(): Record<string, number>;
  /** queries still pending (a harness must not read means before these land) */
  outstanding(): number;
  /** queries dropped unanswered since the last reset */
  lostQueries(): number;
  reset(): void;
  /** restrict which segment names are opened (WebGL: the hide-sweep bench uses it) */
  setFilter(allow: ((name: string) => boolean) | null): void;
  dispose(): void;
}
