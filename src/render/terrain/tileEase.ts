/* tileEase.ts - a drawn tile that gets new heights turns into them instead of jumping.
 * Purpose: a slide of the ground window gives far tiles finer ground (terrainSystem followGround). Inputs: the five
 *   arrays a tile shows and the five it should show. Outputs: TileEase.at(ms) -> the arrays to upload now, or null
 *   between two steps; `done` once they are the new ones.
 * Invariants: starts exactly at the old arrays and ends with the new ones themselves, not copies.
 * How to change safely: normals are half floats, blended by their rank among half floats: in order, and no decoding. */
import { smoothstep } from '../../core/math';
import type { ChunkResult } from '../../workers/terrainJob';

export type TileArrays = Pick<ChunkResult, 'height' | 'heightParent' | 'normals'>;
const EASE_MS = 1600, STEP_MS = 50;
const rank = (h: number): number => (h & 0x8000 ? -(h & 0x7fff) : h);
const half = (r: number): number => (r < 0 ? 0x8000 | -r : r);

export class TileEase {
  done = false;
  private last = 0;
  private readonly now: TileArrays;

  constructor(private readonly from: TileArrays, private readonly to: TileArrays, private readonly t0: number) {
    const copy = <T extends Float32Array | Uint16Array>(a: T): T => a.slice() as T;
    this.now = { height: copy(from.height), heightParent: copy(from.heightParent), normals: from.normals.map(copy) as TileArrays['normals'] };
  }

  at(ms: number): TileArrays | null {
    if (ms - this.last < STEP_MS) return null;
    this.last = ms;
    const u = smoothstep(0, EASE_MS, ms - this.t0), { from, to, now } = this;
    this.done = u >= 1;
    if (this.done) return to;
    for (const key of ['height', 'heightParent'] as const) {
      const a = from[key], b = to[key], o = now[key];
      for (let k = 0; k < o.length; k++) o[k] = a[k]! + (b[k]! - a[k]!) * u;
    }
    now.normals.forEach((o, i) => {
      const a = from.normals[i]!, b = to.normals[i]!;
      for (let k = 0; k < o.length; k++) { const r = rank(a[k]!); o[k] = half(Math.round(r + (rank(b[k]!) - r) * u)); }
    });
    return now;
  }
}
