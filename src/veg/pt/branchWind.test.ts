import { describe, expect, it } from 'vitest';
import { branchWind, BWIND_RANGE_M, octEncode } from './branchWind';

/** synthetic graph: trunk (path 0, vertical 4 m), a limb off it at t=0.5 (+x, 2 m),
 *  a twig off the limb at t=1 (+z, 1 m). rows 2, sides 2 (3x3 verts each), extra 0. */
function ring(x: number, y: number, z: number): number[] { return [x, y, z, x, y, z, x, y, z]; }
const pos = new Float32Array([
  ...ring(0, 0, 0), ...ring(0, 2, 0), ...ring(0, 4, 0),
  ...ring(0, 2, 0), ...ring(1, 2, 0), ...ring(2, 2, 0),
  ...ring(2, 2, 0), ...ring(2, 2, 0.5), ...ring(2, 2, 1)
]);
const grids = [2, 2, 0, 2, 2, 1, 2, 2, 2];
const links = [-1, 0, 0, 0, 0.5, 0, 1, 1, 0];

describe('branchWind', () => {
  const r = branchWind({ woodPos: pos, grids, links, leafCount: 1, leafLinks: [2, 1], leafVerts: 6, seed: 3 });
  const arm = (a: Uint16Array, v: number, c: number): number => (a[v * 4 + c]! / 65535) * BWIND_RANGE_M;
  it('trunk never moves', () => {
    for (let v = 0; v < 9; v++) { expect(arm(r.wood, v, 0)).toBe(0); expect(arm(r.wood, v, 2)).toBe(0); }
  });
  it('limb arm grows t^2 x length, zero at its base', () => {
    expect(arm(r.wood, 9, 0)).toBe(0);
    expect(arm(r.wood, 12, 0)).toBeCloseTo(0.5, 2);
    expect(arm(r.wood, 15, 0)).toBeCloseTo(2, 2);
  });
  it('twig carries the limb tip arm and starts its own chain at the joint', () => {
    expect(arm(r.wood, 18, 0)).toBeCloseTo(2, 2);
    expect(arm(r.wood, 18, 2)).toBe(0);
    expect(arm(r.wood, 24, 2)).toBeCloseTo(1, 2);
    // the leaf at the twig tip moves with the twig tip
    expect(r.leaf![0]).toBe(r.wood[24 * 4]);
    expect(r.leaf![2]).toBe(r.wood[24 * 4 + 2]);
  });

  it('octahedral axes round-trip within 1.5 degrees at 8 bits', () => {
    const dec = (u: number, v: number): number[] => {
      const fx = u * 2 - 1, fy = v * 2 - 1, z = 1 - Math.abs(fx) - Math.abs(fy), t = Math.max(-z, 0);
      const x = fx + (fx >= 0 ? -t : t), y = fy + (fy >= 0 ? -t : t), l = Math.hypot(x, y, z);
      return [x / l, y / l, z / l];
    };
    for (const n of [[1, 0, 0], [0, 1, 0], [0, 0, -1], [0.6, -0.48, -0.64], [-0.3, 0.9, 0.316]]) {
      const l = Math.hypot(n[0]!, n[1]!, n[2]!);
      const e = octEncode(n[0]! / l, n[1]! / l, n[2]! / l).map((c) => Math.round(c * 255) / 255);
      const d = dec(e[0]!, e[1]!);
      const dot = (d[0]! * n[0]! + d[1]! * n[1]! + d[2]! * n[2]!) / l;
      expect(Math.acos(Math.min(1, dot)) * 180 / Math.PI).toBeLessThan(1.5);
    }
  });
});
