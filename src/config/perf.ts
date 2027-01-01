/* perf.ts - CPU frame-pacing tuning.
 * Purpose: the ground-cover rebuilds (4 scatter kinds + grass) each had their
 * own per-frame time budget, so one frame could carry all five budgets at once
 * (flight traces: 85 ms frames, grass 28-30 ms, bush 16 ms, scatter 16 ms).
 * These knobs make the budgets SHARED: `core/frameBudget.ts` publishes one
 * deadline per frame and every rebuild loop stops at min(own, shared).
 * Inputs: none (pure data). Outputs: REBUILD_V1.
 * Invariants: budgetMs > 0; floorCells >= 1 and floorBudgetMs > 0 together are
 * the progress guarantee on a starved box (a budget alone cannot make progress
 * while every thread is slow).
 * How to change safely: both are exposed in the debug GUI; raising budgetMs
 * past ~8 ms re-creates the 16.7 ms frame the gate forbids at 60 fps. Raising
 * floorBudgetMs raises the WORST frame, not the average, because the floor is
 * what runs after the deadline is already spent.
 * How to change safely: budgetMs is exposed in the debug GUI; raising it past
 * ~8 ms re-creates the 16.7 ms frame the gate forbids at 60 fps.
 */

export interface RebuildTuning {
  /** Total main-thread rebuild ms allowed per frame, shared by ALL streams. */
  budgetMs: number;
  /** Cells/patches each stream still builds per frame after the shared budget
   * is spent, so a starved box (SwiftShader shots) still converges. Capped in
   * AGGREGATE by `floorBudgetMs`, because a cell costs 5-11 ms on the frames
   * where the camera crosses a boundary (the capped flight trace: 5 streams x
   * one cell = 52 ms) - the per-stream count alone multiplies. */
  floorCells: number;
  /** ms of past-deadline rebuild work the WHOLE frame may spend. */
  floorBudgetMs: number;
  /** Camera speed, m/s, above which both budgets shrink in step with it, down to `leastShare`: plants the
   * camera passes within a second are not worth a frame. Walking and plain flight stay below it. */
  fullToMps: number;
  leastShare: number;
}

export const REBUILD_V1: RebuildTuning = {
  budgetMs: 4, // ms/frame; the flight p95 gate is 20 ms, rebuilds stay well under
  floorCells: 2, // per stream per frame, bounded by floorBudgetMs below
  floorBudgetMs: 12, // ~one expensive cell + slack: keeps the worst frame under
  // one 60 Hz period (16.7 ms of budget + 12 ms floor ~= 28 ms < 33.3 ms)
  fullToMps: 80,
  leastShare: 0.25
};
