/* cellEdge.ts - one cell's place in the drawn set, with a margin so it cannot flicker.
 *
 * Purpose: the ring walk decides, per cell, "drawn this frame or not". A bare
 * `d <= edge` test answers that question on a knife edge: a cell sitting at the
 * edge flips out and back as the camera steps a few centimetres, and every instance
 * in it appears and disappears with it (LOD_AUDIT 1 #3 - rocks dropping out for
 * 1-3 frames). Godot's visibility margin and LOD hysteresis in general fix this by
 * giving the question two answers depending on where the cell came from.
 * Inputs: `wasIn` (the cell was drawn by the previous plan), the distance from the
 * camera to the cell CENTRE in metres, the join edge in metres, the leave margin in
 * metres (from `cellMarginM`, i.e. in cell units, see budgetScale.ts).
 * Outputs: true = this cell belongs in the drawn set this frame.
 * Invariants:
 * - Joins at `d < edge`, leaves at `d > edge + margin`, and inside that band the
 *   answer is exactly `wasIn`. The band is therefore the only place where history
 *   matters, which is what a "no sudden pop" review must look at.
 * - Monotone in time, not in distance: a cell that walked out and back does NOT
 *   re-join mid-band (it was out) and does not leave mid-band (it was in) - so a
 *   camera orbiting the edge distance cannot make a field flicker.
 * - `marginM >= 0`; a margin of 0 degenerates to the plain edge test, which is the
 *   knob for an A/B of this rule.
 * How to change safely: pure function, no state - the caller owns the set of
 *   `wasIn` keys (cellPlanner.ts) and must refresh it from the cells it ACTUALLY
 *   drew, or a cell that was skipped for budget reasons keeps a stale "was in".
 *   Distance is to the cell centre; the walk's own ring order already guarantees
 *   nearest-first, so a cell can only join once its nearer neighbours have. */

/** Hysteresis (Godot visibility margin): a cell joins at d < edge, leaves at
 * d > edge + margin; inside the band the previous answer holds. */
export function cellIn(wasIn: boolean, d: number, edgeM: number, marginM: number): boolean {
  if (d < edgeM) return true;
  if (d > edgeM + marginM) return false;
  return wasIn;
}
