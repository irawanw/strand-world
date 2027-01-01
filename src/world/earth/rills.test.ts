import { describe, expect, it } from 'vitest';
import { VOLCANIC_RILLS as T } from '../../config/ground/erosion';
import { cutRills, firstSquare, RILL_GRID, type RillCut, rillsOf, runOut, type Square, type Survey } from './rills';

const M = 1024 + 192, CELL = 15.625, half = (RILL_GRID.n * RILL_GRID.cellM) / 2, MOVED = -384;
/** A cone on a plain, in frame coordinates, seen through the window whose first inner texel is `at`. */
function cone(at: number, had?: RillCut, moved = MOVED, only?: Square): RillCut {
  const h = new Float32Array(M * M);
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const x = (at - 96 + i + 0.5) * CELL - half, z = (at - 96 + j + 0.5) * CELL - half;
    h[j * M + i] = 100 + Math.max(0, 500 - 0.7 * Math.hypot(x, z));
  }
  const s: Survey = { h, m: M, cellM: CELL, i0: at - 96, j0: at - 96, margin: 96 };
  return cutRills(s, T, had, moved, moved, only);
}

describe('rills', () => {
  const first = cone(0), a = rillsOf(first.cells, 0, 0), b = rillsOf(cone(128).cells, 128 * CELL, 128 * CELL);
  it('cuts the cone, leaves the plain, and agrees between two windows', () => {
    let deep = 0, diff = 0, plain = 0, steps = 0, edge = 0;
    for (let k = 0; k < 4000; k++) {
      const r = 200 + (k % 40) * 8, w = k * 0.0137, x = r * Math.cos(w), z = r * Math.sin(w), d = a(x, z);
      deep = Math.max(deep, d); diff = Math.max(diff, Math.abs(d - b(x, z)));
      plain = Math.max(plain, a(4 * x + Math.sign(x) * 900, 4 * z + Math.sign(z) * 900));
      // crisp across a rib, but no saw teeth on the way down it: the bend over 2 m each way
      const u = Math.cos(w), v = Math.sin(w), bend = (p: number, q: number): number => Math.abs(a(x + p, z + q) - 2 * d + a(x - p, z - q));
      steps = Math.max(steps, bend(u, v)); edge = Math.max(edge, bend(-v, u));
    }
    console.info({ deep, diff, plain, steps, edge });
    expect(deep).toBeGreaterThan(6);
    expect(plain).toBe(0);
    expect(diff).toBeLessThan(0.13);
    expect(steps).toBeLessThan(0.17);
    expect(edge).toBeGreaterThan(0.2);
  });

  it('moves with the player: new ground is cut as if it had always been in the window', () => {
    // the window comes from far away, so the cone lies on both sides of the line between kept and new ground
    const whole = cone(384).cells, moved = cone(384, cone(512)).cells;
    let most = 0, off = 0, count = 0;
    for (let k = 0; k < whole.length; k++) if (whole[k]! + moved[k]! > 0) {
      const d = Math.abs(whole[k]! - moved[k]!) * 0.09; most = Math.max(most, d); off += d; count++; }
    console.info({ most, mean: off / count, count });
    expect(count).toBeGreaterThan(1000);
    expect(off / count).toBeLessThan(0.1);
  });

  it('starts round the player: near ground is final, its gullies run out softly, the rest follows', () => {
    const only = firstSquare(700, -300), some = cone(0, undefined, 0, only), soft = rillsOf(runOut(some.cells, only, 0, 0), 0, 0);
    expect(some.done.reduce((p, d) => p + d, 0)).toBe(4);
    let near = 0, edge = 0;
    for (let k = 0; k < 2000; k++) {
      const w = k * 0.0137, r = 200 + (k % 40) * 8;
      near = Math.max(near, Math.abs(a(r * Math.cos(w), r * Math.sin(w)) - soft(r * Math.cos(w), r * Math.sin(w))));
      edge = Math.max(edge, soft(only.x + only.half - 4, (k - 1000) * 2));
    }
    expect(near).toBe(0); expect(edge).toBeLessThan(0.2);
    expect(Buffer.compare(cone(0, some, 0).cells, first.cells)).toBe(0);
  });
});
