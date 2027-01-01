/* shadeFeed.ts - the trees that cast into the far shade maps, read straight from the forest.
 * Purpose: the far shade is soft, so an even share of every cell (hash prefix) is enough, each crown drawn
 *   larger for the ones left out. Inputs: ForestField, crown radius per layer.
 * Outputs: shadeFeed -> fill (casters inside a square into instance arrays), snapshot (splat mode, once).
 * Invariants: no copy of the forest is kept; `cap` bounds what fill writes.
 * How to change safely: farSunBake.ts and vistaShadeBake.ts size their buffers from `cap`. */
import { IMPOSTOR_DENSITY } from '../../config/habitat/compositions/oakWoodland';
import type { FarShadeData } from '../shadow/farShadeBake';
import type { InstArrays } from './fieldCells';
import type { ForestField } from './forestField';

const SHARE = 0.35, GROW = Math.min(IMPOSTOR_DENSITY.scaleCap, Math.sqrt(1 / SHARE));

export interface ShadeFeed {
  readonly field: ForestField;
  readonly cap: number;
  /** Casters within `h` metres of (cx, cz), written from instance 0; returns how many. */
  fill(out: Omit<InstArrays, 'k'>, cx: number, cz: number, h: number): number;
  snapshot(): FarShadeData;
}

export function shadeFeed(field: ForestField, crownR: readonly number[]): ShadeFeed {
  const { base: b, table, records } = field, cap = Math.ceil(field.cap * SHARE) + table.count.length;
  const each = (x0: number, z0: number, x1: number, z1: number, take: (id: number) => void): void =>
    field.forCells(x0, z0, x1, z1, (c) => {
      const s = table.start[c]!, n = Math.max(1, Math.ceil(table.count[c]! * SHARE));
      for (let id = s; id < s + n; id++) take(id);
    });
  return {
    field, cap,
    fill(out, cx, cz, h) {
      const room = out.y.length;
      let d = 0;
      each(cx - h, cz - h, cx + h, cz + h, (id) => {
        if (d >= room) return;
        out.o[d * 3] = b.o[id * 3]!; out.o[d * 3 + 1] = b.o[id * 3 + 1]!; out.o[d * 3 + 2] = b.o[id * 3 + 2]!;
        out.y[d] = b.y[id]!; out.s[d] = b.s[id]! * GROW; out.l[d++] = b.l[id]!;
      });
      return d;
    },
    snapshot() {
      const ids: number[] = [];
      for (const p of field.list()) for (let c = p.slot * 1024; c < (p.slot + 1) * 1024; c++)
        for (let k = 0, n = Math.ceil(table.count[c]! * SHARE); k < n; k++) ids.push(table.start[c]! + k);
      return { o: Float32Array.from(ids.flatMap((i) => [b.o[i * 3]!, b.o[i * 3 + 1]!, b.o[i * 3 + 2]!])),
        g: Float32Array.from(ids, (i) => records[i * 6 + 1]!), r: Float32Array.from(ids, (i) => crownR[b.l[i]!]! * records[i * 6 + 4]! * GROW),
        y: Float32Array.from(ids, (i) => b.y[i]!), s: Float32Array.from(ids, (i) => b.s[i]! * GROW), l: Float32Array.from(ids, (i) => b.l[i]!) };
    }
  };
}
