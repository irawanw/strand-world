/* frameBudget.ts - ONE shared per-frame time budget for streaming rebuilds
 * (CPU2,: "all scatter rebuilds share one per-frame time budget,
 * e.g. 4 ms total ... so systems never all rebuild on the same frame").
 * Purpose: five ground-cover streams (rock/bush/tree/palm + grass) each capped
 * their own rebuild loop; the caps added up to 85 ms frames. App calls
 * `beginFrame()` once per frame before `systems.update`; every rebuild loop
 * stops at min(its own deadline, `deadline()`), so the total stays ~budgetMs.
 * adds the AGGREGATE progress floor: a cell costs 5-11 ms on a boundary
 * frame, so a per-stream floor of N cells multiplied into 5 streams x ~10 ms =
 * the 50 ms frames the capped flight trace measured. Past the deadline a stream
 * may still build cells while `floorLeft()` > 0 and charges the cost, so the
 * whole frame keeps ONE expensive cell of guaranteed progress, not five.
 * Inputs: performance.now(); config/perf.ts REBUILD_V1 (via App).
 * Outputs: a monotone-ish deadline per frame. No allocations per frame.
 * Invariants: before the first `beginFrame` the deadline and the floor are
 * +Infinity, so a stream that updates before the loop starts keeps its old
 * behaviour. Consumers must NEVER cache the deadline across a frame boundary.
 * How to change safely: the interface is read-only for consumers; only App
 * calls beginFrame. Tests: core/frameBudget.test.ts.
 */

export interface FrameBudget {
  /** performance.now() value rebuild loops must stop past. */
  deadline(): number;
  /** ms left in this frame's shared budget (can go negative). */
  remaining(): number;
  /** ms of PROGRESS-FLOOR work left this frame, shared by every stream
   * . A stream past `deadline()` may still build one cell/patch while
   * this is positive, then charges what that cell actually cost. */
  floorLeft(): number;
  /** Charge `ms` of past-deadline work against the frame's shared floor. */
  chargeFloor(ms: number): void;
}

export interface FrameBudgetController extends FrameBudget {
  /** Called once per frame from App.step, before any system update.
   * `floorMs` is the AGGREGATE past-deadline allowance for the whole frame -
   * per-stream floors multiply (5 streams x 1 expensive cell = 50 ms frames). */
  beginFrame(budgetMs: number, floorMs?: number, eye?: Spot, dt?: number): void;
}

/** With a `pace`, a frame told where the eye is gets the share its speed allows. */
export function createFrameBudget(pace?: SpeedShare): FrameBudgetController {
  let deadline = Number.POSITIVE_INFINITY;
  /* Infinity before the first frame, like `deadline`: a stream that runs
   * before the loop starts keeps its old per-stream floor. */
  let floorMs = Number.POSITIVE_INFINITY;
  let floorUsed = 0;
  return {
    beginFrame: (budgetMs: number, floorMs2 = Number.POSITIVE_INFINITY, eye?: Spot, dt = 0): void => {
      const share = pace && eye ? pace.next(eye, dt) : 1;
      deadline = performance.now() + budgetMs * share;
      floorMs = floorMs2 * share;
      floorUsed = 0;
    },
    deadline: (): number => deadline,
    remaining: (): number => deadline - performance.now(),
    floorLeft: (): number => floorMs - floorUsed,
    chargeFloor: (ms: number): void => {
      floorUsed += ms;
    }
  };
}

interface Spot { readonly x: number; readonly y: number; readonly z: number }

/** The share (least..1) of the budget a camera gets at its present speed; call once a step. */
export class SpeedShare {
  private readonly last = { x: Number.NaN, y: 0, z: 0 };

  constructor(private readonly fullToMps: number, private readonly least: number) {}

  next(p: Spot, dt: number): number {
    const l = this.last, moved = Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z);
    l.x = p.x; l.y = p.y; l.z = p.z;
    if (!(moved > this.fullToMps * dt)) return 1; // also the first step, which has no speed yet
    return Math.max(this.least, (this.fullToMps * dt) / moved);
  }
}
