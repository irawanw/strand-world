/* world/habitat/band.ts - the ONE band ramp every habitat reader uses
 * (docs/G13_HABITAT.md 3b).
 * Purpose: turn a measured field value (moisture, slope, sun, curvature,
 * dryness, height) into 0..1 "this ground suits that layer", in exactly one
 * place, so a forb, a bush, a rock field and the sward all answer for the same
 * ground the same way.
 * Inputs: a value and a four-number band [a, b, c, d].
 * Outputs: 0..1.
 * Invariants: this is the ramp `world/scatter/flowerField.ts` has always used,
 * moved here verbatim - the same smoothstep, the same open-end rule (a >= b
 * means "no lower ramp", c >= d means "no upper ramp"), so a reader that
 * switches to it cannot change a single pixel. It is re-exported from there for
 * that reason. NO numeric literal except the math constants 0 and 1: every band
 * number comes from config (docs/CODE_RULES.md 4a, docs/G13_HABITAT.md 3b).
 * How to change safely: the four numbers are ordered a <= b <= c <= d; the
 * composition validator (world/habitat/composition.ts) rejects a file whose
 * bands are not, so keep this function's meaning and the validator together. */
import { smoothstep } from '../../core/math';

/** [risesFrom, fullAt, fullUntil, goneAt] in the field's own units. */
export type Band = readonly [number, number, number, number];

export function band(v: number, [a, b, c, d]: Band): number {
  const up = a >= b ? 1 : smoothstep(a, b, v);
  const down = c >= d ? 1 : 1 - smoothstep(c, d, v);
  return up * down;
}

/** True when a band is usable by `band()`: ordered, and open only at the ends
 * the ramp can be open at (a >= b or c >= d are the documented "no ramp"
 * degenerations, which is why equality is allowed). */
export function bandIsOrdered(b: Band): boolean {
  return b[0] <= b[1] && b[1] <= b[2] && b[2] <= b[3];
}
