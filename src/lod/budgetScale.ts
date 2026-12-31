/* budgetScale.ts - over an instance budget the DISTANCE shrinks; nothing is dropped.
 *
 * Purpose: the Props streams cap how many instances a kind may draw
 * (`ScatterKindTuning.maxInstances`). The old answer to hitting the cap was
 * "this cell and everything farther are out" (cellPlanner.visit), which flips the
 * SET of drawn cells from frame to frame as the camera moves - the measured cause
 * of trees changing form up to 38 times on a fly route (docs/arch/P0_BASELINE.md 2).
 * This module is the replacement rule, taken from Unreal Niagara's
 * "Max Distance Scale by Global Budget Use": the budget moves the far EDGE by a
 * small factor per plan, so over budget the reach eases in and, once there is room
 * again, eases back out. The set of drawn cells then changes by a ring at a time,
 * inside the fade band, instead of snapping.
 * Inputs: this plan's use of the cap (`used / cap`), the previous scale.
 * Outputs: the next scale, a multiplier on a kind's `drawM` (1 = the full distance).
 * Invariants:
 * - Pure: the same (prev, used, cap) always gives the same answer, so a replay of
 *   a seeded route replays its scale curve and its screenshots stay comparable.
 * - Bounded: `min <= nextScale <= 1` for any input, and `prev` itself is trusted to
 *   be inside that range; a `cap <= 0` (a kind switched off before its cfg landed)
 *   returns `prev` rather than a NaN, because a NaN scale would blank the stream.
 * - Asymmetric on purpose: `shrink` is a factor (multiplicative, so the last few
 *   percent of reach costs as many plans as the first) and `grow` is a step
 *   (additive, so recovery is slow and cannot chase a single cheap frame).
 *   The `high`/`low` pair is a dead band: between them the scale does not move at
 *   all, which is what stops a stream that sits exactly at its cap from breathing.
 * How to change safely: the numbers live in BUDGET_SCALE_V1 and nowhere else (the
 *   arch_check distance ratchet exempts src/lod/ for exactly this reason).
 *   `nextScale` is pure and takes its own `prev`; the STATE (the scale a stream is
 *   running at, the cells it drew) belongs to `BudgetReach` below, one per stream,
 *   so a stream's fade and its drawn set read the same object. `marginCells` is the
 *   hysteresis of cellEdge.ts, in CELL units, because the cell grid differs per
 *   kind - convert it with `cellMarginM`, never at the call site. */
import { cellIn } from './cellEdge';

export interface BudgetScaleCfg {
  /** use above this share of the cap starts the shrink */
  high: number;
  /** use below this share starts the recovery */
  low: number;
  /** per-plan factor while over budget (multiplicative) */
  shrink: number;
  /** per-plan step while under budget (additive) */
  grow: number;
  /** the floor: the reach never closes past this share of `drawM` */
  min: number;
  /** how far past the join edge a cell may stay drawn, in cell edges (hysteresis) */
  marginCells: number;
}

/** The one budget rule of the Props streams (P1, docs/SCALE_ARCHITECTURE.md 4.3). */
export const BUDGET_SCALE_V1: BudgetScaleCfg = {
  high: 0.9,
  low: 0.75,
  shrink: 0.97,
  grow: 0.005,
  min: 0.3,
  /** one cell: a cell that was drawn keeps its place for one grid step past the
   * edge, which is the smallest distance that cannot flip on a rounding step */
  marginCells: 1
};

/** Next distance scale from this plan's use of the cap (`used / cap`). Pure. */
export function nextScale(prev: number, used: number, cap: number, c = BUDGET_SCALE_V1): number {
  if (cap <= 0) return prev; // no budget to judge (a kind that is off): never poison with NaN
  const use = used / cap;
  if (use > c.high) return Math.max(c.min, prev * c.shrink);
  if (use < c.low) return Math.min(1, prev + c.grow);
  return prev;
}

/** The leave margin in metres for a grid with `cellM` edges (see `cellEdge.ts`). */
export function cellMarginM(cellM: number, c = BUDGET_SCALE_V1): number {
  return c.marginCells * cellM;
}

/** One Props stream's distance state, held between plans by its cell planner: the
 * budget's `scale`, this plan's two cell edges and the memory of what the stream
 * drew. It lives in src/lod/ because it IS the stream's distance - the planner only
 * asks it about cells, and the far fade reads `scale` off it, so the drawn set and
 * the shader edge can never be two different numbers.
 * Call order per plan: `begin(drawM, cellM)` -> `wants(key, dSq)` then
 * `remember(key)` / `add(key)` / `capHit()` per cell -> `end(used, cap)`.
 * `drawn` is valid from `end()` until the next `begin()`. */
export class BudgetReach {
  /** The budget's share of `drawM` (1 = the full reach); the far fade multiplies by it. */
  scale = 1;
  /** Plans the instance cap stopped since boot. A safety-net counter: `scale` is the
   * mechanism, and the target here is 0 (reported by debug/lodProbe.ts). */
  capHits = 0;
  /** Plans where the budget MOVED THE REACH IN (a shrink step). `capHits` only sees
   * the hard cap, and `scale` is one instant, so a stream that was throttled during
   * the boot flood and grew back reads `scale 1, capHits 0` - which is what hid the
   * palm cam in P1b. These two say what actually happened since boot. */
  shrinkHits = 0;
  /** The smallest `scale` since boot (1 = the reach never moved at all). */
  minScale = 1;
  /** Cells in the history memory after the last `end()` (the size of `wasIn`). The
   * P1b3 regression counter: the whole-disc memory was ~196k on the palm grid and
   * that is what starved the boot flood, so the probe reads this to show the memory
   * is a few hundred keys in the RENDERED page, not only in the unit test. */
  memCells = 0;
  /** The cells behind `cellIn`'s hysteresis: what the last plan had to DRAW (its
   * records were present) or was still ASKING for (PENDING), and the one `remember`
   * is filling now. Swapped at `end`, never reallocated.
   * Membership is DISTANCE plus DRAWABILITY, never "did we pack it under the cap":
   * the far edge of every kind is permanently mid-stream, and a cell that lost its
   * place while its worker reply was in flight had to wait for the camera to close a
   * whole margin cell to come back - which while moving away is never. That churn was
   * measured on the user route (rocks max 5 -> 9 form changes) before the split.
   * THE CARRIER (P1b4, the planner's ruling after two failed shapes):
   * - WHOLE REACH, like `3fff879`: no radius limit on the memory. The band carrier
   *   (`1790fea`, remember only `[edge - slack, leave edge]`) FAILED the fly gate on
   *   the deployed page - trees 7/12 max 57 and 43 against max 4 on `3fff879`
   *   (TRACKER 11-14 13:24) - because a cell the camera passes inside the edge has to
   *   ride its one margin past the leave edge too, and the band had forgotten it.
   *   Hysteresis at FLIGHT speed needs the history of everything the walk reached.
   * - ONLY DRAWABLE CELLS, which is what makes the whole reach affordable: `remember`
   *   is called for a cell whose records are here and non-empty, or that is PENDING.
   *   An EMPTY cached cell is never inserted (it draws nothing, so what it would ride
   *   is moot), and an UNCACHED cell is never inserted either (the walk hands it to
   *   `obtainCell` - requested or generated - whether or not history knows it, so
   *   forgetting it costs nothing). On the palm grid (cellM 8, drawM 2000, ~196k
   *   cells of which palms are mostly empty) that is a few hundred keys instead of
   *   ~196k Set inserts per plan - the cost that starved the boot flood (210 vs 409
   *   palms at the uwalk golden cam, measured 11-14 13:00 on one build). */
  private wasIn = new Set<number>();
  private nextIn = new Set<number>();
  /** What the plan actually packed (data present and under the cap). `pack` writes
   * exactly these, so a cell that is in the reach but empty costs no copy. */
  private packed = new Set<number>();
  /** This plan's edges: join at `drawM * scale`, leave one cell later. */
  private joinM = 0;
  private joinSq = 0;
  private marginM = 0;
  private leaveSq = 0;
  /** The leave edge squared, for the post-walk repair pass (cellRepair.ts). */
  get leaveEdgeSq(): number {
    return this.leaveSq;
  }
  /** The last plan's hysteresis memory, for the same repair pass. */
  get memory(): ReadonlySet<number> {
    return this.wasIn;
  }

  /** Start a plan: recompute the edges for this scale and grid, open the memory. */
  begin(drawM: number, cellM: number): void {
    this.joinM = drawM * this.scale;
    this.marginM = cellMarginM(cellM);
    const leaveM = this.joinM + this.marginM;
    this.joinSq = this.joinM * this.joinM;
    this.leaveSq = leaveM * leaveM;
    this.nextIn.clear();
    this.packed.clear();
  }

  /** Does the cell with squared camera distance `dSq` belong in the drawn set?
   * Past the leave edge the answer is "out" whatever last frame said, inside the
   * join edge it is "in", so only the one-cell band between them pays a sqrt for
   * `cellIn` - the ring walk's hot path (most cells are far) stays on squares. */
  wants(key: number, dSq: number): boolean {
    if (dSq > this.leaveSq) return false;
    if (dSq < this.joinSq) return true;
    return cellIn(this.wasIn.has(key), Math.sqrt(dSq), this.joinM, this.marginM);
  }

  /** This cell has something to draw next plan (its records are here) or is on its
   * way (PENDING): it gets a place in the history memory, so it rides its margin past
   * the leave edge instead of flipping. Call it ONLY for those two states - an empty
   * or uncached cell must NOT be inserted (see `wasIn`). */
  remember(key: number): void {
    this.nextIn.add(key);
  }

  /** The plan packed this cell: in the reach, and its records go into the buffers. */
  add(key: number): void {
    this.remember(key);
    this.packed.add(key);
  }

  /** The walk stopped because the instance cap was spent. */
  capHit(): void {
    this.capHits++;
  }

  /** End of the plan: what it just drew becomes the memory, and its use of the cap
   * moves the reach for the NEXT plan (never for this one). */
  end(used: number, cap: number): void {
    const drew = this.nextIn;
    this.nextIn = this.wasIn;
    this.wasIn = drew;
    this.memCells = drew.size;
    const before = this.scale;
    this.scale = nextScale(this.scale, used, cap);
    if (this.scale < before) this.shrinkHits++;
    if (this.scale < this.minScale) this.minScale = this.scale;
  }

  /** The cells this plan packed, in walk order - exactly what `pack` must write.
   * A subset of the reach: a cell inside the distance with no records draws nothing. */
  get drawn(): ReadonlySet<number> {
    return this.packed;
  }
}
