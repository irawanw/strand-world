/* world/scatter/rockIndex.ts - "how far to the nearest rock", answered from the
 * rocks the world actually plants (docs/G13_HABITAT.md 4 H4).
 * Purpose: the flower-skirt (world/habitat/skirt.ts) has to ring the SAME stones
 * the player sees, so the distance cannot come from a second placement rule or a
 * list of hand-placed boulders - it comes from `CellScatter` itself, the one
 * generator the renderer and the veg worker stream from. Same seed, same cells,
 * same rocks: the ring is where the rock is, or it is nowhere.
 * Inputs: a `RockSource` - anything that places rocks one cell at a time, which
 * in the game is the rock kind's `CellScatter` and in a test is a fixed list -
 * plus the three numbers that make a cell readable (`cellM`, `maxPerCell`, and
 * the reach a reader asks about).
 * Outputs: a `RockDistance` - `distanceM(x, z)` to the nearest rock, `Infinity`
 * when nothing is within `reachM`. With `radiusM` the answer is to the stone's
 * EDGE; without it, to its CENTRE (the shipped default, which no ring reads).
 * Invariants: pure in the sense that matters - no randomness of its own, so two
 * queries at one place always agree, and the cache is only a cache (clearing it
 * changes nothing but the cost). Allocation is per CELL, once.
 * R2b (planner 01:17) is why `radiiM` exists: a ring stated in metres from a rock
 * CENTRE is a ring drawn INSIDE the stone - the 2.2-scale boulders here are some
 * 8 m across, so the composition's 0.6-3.2 m skirt sat entirely under the model
 * and nothing read at its foot (the review's "no soil at the foot of the rock").
 * Given a footprint radius the answer is the distance OUTSIDE the stone, clamped
 * at zero, which is the unit the ring numbers were always meant in; the radius
 * scales with the instance, so a small stone gets a small offset.
 * How to change safely: `reachM` must be the largest distance any reader asks
 * about PLUS the largest footprint radius, or a rock just outside it fails to
 * cast its ring and the skirt gets a hard border (the same trap as
 * `trailReachM`). Growing the ring means growing the reach in the same commit,
 * and so does passing a bigger `radiusM`/`scaleMax` - the cell box test subtracts
 * that radius before it rejects a cell, or a big rock whose CENTRE is far but
 * whose EDGE is near would be skipped. */
import { I_MODEL, I_SCALE, I_X, I_Z, INSTANCE_STRIDE } from './scatter';
import type { RockDistance } from '../habitat/skirt';

export interface RockIndexOptions {
  /** the scatter's cell edge, metres (`ScatterKindTuning.cellM`) */
  readonly cellM: number;
  /** the most instances one cell can write (`maxPerCell`) */
  readonly maxPerCell: number;
  /** the largest distance a reader asks about, metres */
  readonly reachM: number;
  /** the scatter's PER-MODEL footprint radius at scale 1, metres, indexed by an
   * instance's model slot (`I_MODEL`) - the list lives in
   * `config/habitat/rockModels.ts` (R2b, planner 01:17). Set it and the answer is
   * the distance beyond that stone's edge; leave it and the answer is centre
   * distance, which is what every shipped reader has always had. */
  readonly radiiM?: readonly number[];
  /** the kind's largest instance scale (`scaleMax`), so the box test can widen by
   * the biggest footprint a cell could hide */
  readonly scaleMax?: number;
}

/** One cell's rocks, compacted to [x, z, r, x, z, r, ...] (`r` = footprint
 * radius, 0 when the caller named no model). */
type CellRocks = Float32Array;

/** The one method the index needs, declared here so the index is testable with a
 * handful of stones instead of a world. `CellScatter` satisfies it as it is. */
export interface RockSource {
  generateCell(ix: number, iz: number, out: Float32Array, offset: number): number;
}

export function createRockIndex(
  source: RockSource,
  o: RockIndexOptions
): RockDistance & { cells(): number } {
  const radiiM = o.radiiM ?? null;
  const maxR = (radiiM ? Math.max(...radiiM, 0) : 0) * (o.scaleMax ?? 1);
  const cells = new Map<string, CellRocks>();
  const scratch = new Float32Array(o.maxPerCell * INSTANCE_STRIDE);
  /* the scan always covers at least the cell the point stands in (a rock in it
   * can sit a cell away and still be inside the reach), while the ANSWER is
   * clamped to `reachM`: a reader must be able to trust `Infinity`. */
  const span = Math.ceil(Math.max(o.reachM, o.cellM) / o.cellM);

  function cellAt(ix: number, iz: number): CellRocks {
    const key = `${ix},${iz}`;
    const hit = cells.get(key);
    if (hit) return hit;
    const n = source.generateCell(ix, iz, scratch, 0);
    const out = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      const b = k * INSTANCE_STRIDE;
      out[k * 3] = scratch[b + I_X]!;
      out[k * 3 + 1] = scratch[b + I_Z]!;
      out[k * 3 + 2] = (radiiM ? radiiM[(scratch[b + I_MODEL] ?? 0) | 0] ?? 0 : 0) * scratch[b + I_SCALE]!;
    }
    cells.set(key, out);
    return out;
  }

  return {
    distanceM(x: number, z: number): number {
      const cx = Math.floor(x / o.cellM);
      const cz = Math.floor(z / o.cellM);
      let best = Number.POSITIVE_INFINITY;
      for (let ix = cx - span; ix <= cx + span; ix++) {
        /* reject the cell by its box first: most of the nine hold nothing and a
         * hypot per rock costs more than four comparisons. */
        const dx = Math.max(ix * o.cellM - x, x - (ix + 1) * o.cellM, 0) - maxR;
        if (dx >= best) continue;
        for (let iz = cz - span; iz <= cz + span; iz++) {
          const dz = Math.max(iz * o.cellM - z, z - (iz + 1) * o.cellM, 0) - maxR;
          if (Math.hypot(dx, dz) >= best) continue;
          const r = cellAt(ix, iz);
          for (let k = 0; k < r.length; k += 3) {
            const d = Math.max(0, Math.hypot(r[k]! - x, r[k + 1]! - z) - r[k + 2]!);
            if (d < best) best = d;
          }
        }
      }
      return best > o.reachM ? Number.POSITIVE_INFINITY : best;
    },
    cells(): number {
      return cells.size;
    }
  };
}
