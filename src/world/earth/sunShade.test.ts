import { describe, expect, it } from 'vitest';
import { RILL_GRID } from './rills';
import { rillPicture, type Sun } from './sunShade';

const M = 1024, N = RILL_GRID.n, CELL = 15.625, h = new Float32Array(M * M);
// a 300 m cone in the middle
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) h[j * M + i] = Math.max(0, 300 - 0.6 * CELL * Math.hypot(i + 0.5 - M / 2, j + 0.5 - M / 2));
const none = new Uint8Array(N * N);
const lit = (sun: Sun | null): ((x: number, z: number) => number) => {
  const t0 = performance.now(), p = rillPicture(h, M, none, sun);
  console.info('ms', Math.round(performance.now() - t0));
  return (x, z) => 1 - p[(Math.floor(z / RILL_GRID.cellM + N / 2) * N + Math.floor(x / RILL_GRID.cellM + N / 2)) * 2 + 1]! / 255;
};

describe('sun shade', () => {
  it('throws the shadow of a hill away from the sun, as long as the sun is low', () => {
    for (const a of [0.4, 1.3, 2.7, 4.4]) {
      const e = 0.3, ux = Math.cos(a), uz = Math.sin(a), at = lit([ux * Math.cos(e), Math.sin(e), uz * Math.cos(e)]), long = 300 / Math.tan(e);
      expect(at(ux * 400, uz * 400)).toBe(1);
      expect(at(-ux * long * 0.85, -uz * long * 0.85)).toBe(0);
      expect(at(-ux * long * 1.1, -uz * long * 1.1)).toBe(1);
      expect(at(-uz * 700, ux * 700)).toBe(1);
    }
  });
  it('has none at noon or before the sun is known', () => {
    expect(lit([0, 1, 0])(-100, 20)).toBe(1);
    expect(lit(null)(-700, 0)).toBe(1);
  });
});
