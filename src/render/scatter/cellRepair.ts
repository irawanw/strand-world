/* cellRepair.ts - P2g step 2A fix (planner brief 05:40, cam 1 "last row of
 * trees flashing together"). The plan walk is budgeted; when the budget or the
 * worker queue runs out mid-walk the walk STOPS (that break is how the frame
 * stays inside its ms), and every cell the previous plan had packed but this
 * walk never reached came out UNPACKED - a cell with full records, still well
 * inside the shader shrink (measured f up to 0.186 at 559 m), simply blinked
 * out for a rebuild and back. The measured table: 2310 removals in 3 s of
 * flight, ALL of them that kind of "cut".
 * This repairs the set after the walk: the previous plan's packed cells are
 * few (hundreds, not the whole disc), so re-checking them is cheap; a cell
 * that has genuinely passed the leave edge is left out (it must leave), and
 * the instance cap still rules. The invariant restored: the packed set never
 * shrinks inside the shader zero point because the WALK stopped - cells enter
 * and leave where f = 0, never mid-dissolve. */
import { INSTANCE_STRIDE } from '../../world/scatter/scatter';
import { PENDING, type CellCache } from './cellCache';

const KEY_BIAS = 2097152;
const KEY_RADIX = 4194304;

/** For each previously-packed cell this walk missed and that has not left the
 * leave edge, call `add(key, instances)` - the caller packs it and owns the
 * cap. `drawn` is the set this plan already packed. */
export function repairPacked(
  prev: Iterable<number>,
  drawn: ReadonlySet<number>,
  cache: CellCache,
  cellM: number,
  camX: number,
  camZ: number,
  leaveSq: number,
  add: (key: number, inst: number) => void
): void {
  for (const key of prev) {
    if (drawn.has(key)) continue;
    const ix = Math.floor(key / KEY_RADIX) - KEY_BIAS;
    const iz = (key % KEY_RADIX) - KEY_BIAS;
    const dx = (ix + 0.5) * cellM - camX;
    const dz = (iz + 0.5) * cellM - camZ;
    if (dx * dx + dz * dz > leaveSq) continue; // it left for good - let it go
    const rec = cache.get(key);
    const inst = rec === undefined || rec === PENDING ? 0 : rec.length / INSTANCE_STRIDE;
    if (inst > 0) add(key, inst);
  }
}
