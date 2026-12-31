/* noise.test.ts - P1.1 acceptance: range, determinism, analytic derivatives
 * vs finite differences, and > 5M samples/s in Node. */
import { describe, expect, it } from 'vitest';
import { Simplex2, Simplex3 } from './simplex';
import { fbm2, ridged2, warp2 } from './fields';

describe('Simplex2', () => {
  it('stays in [-1,1] with real spread over 1e6 samples', () => {
    const n = new Simplex2(7);
    let min = Infinity;
    let max = -Infinity;
    let out = 0;
    for (let i = 0; i < 1_000_000; i++) {
      const v = n.value(i * 0.137, (i % 977) * 0.311);
      if (v < -1 || v > 1) out++;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(out).toBe(0);
    expect(min).toBeLessThan(-0.5);
    expect(max).toBeGreaterThan(0.5);
  });

  it('is deterministic per seed and differs across seeds', () => {
    const a = new Simplex2(7);
    const b = new Simplex2(7);
    const c = new Simplex2(8);
    for (let i = 0; i < 100; i++) {
      expect(a.value(i * 0.7, i * -1.3)).toBe(b.value(i * 0.7, i * -1.3));
    }
    // Scatter across the plane: a straight trajectory like (i*a, i*b) can
    // lie exactly on the x0==y0 simplex diagonal, where gradient-symmetry
    // swaps make unrelated seeds agree.
    let same = 0;
    for (let i = 0; i < 100; i++) {
      const va = a.value((i * 7919 % 997) * 0.137 + 2.3, (i * 104729 % 991) * 0.311 - 5.7);
      if (va === c.value((i * 7919 % 997) * 0.137 + 2.3, (i * 104729 % 991) * 0.311 - 5.7)) same++;
    }
    expect(same).toBeLessThan(5);
  });

  it('matches analytic gradients against central differences', () => {
    const n = new Simplex2(7);
    const g = new Float32Array(2);
    const h = 1e-4;
    for (let i = 0; i < 200; i++) {
      const x = i * 0.417;
      const y = i * -0.281 + 13.7;
      const v = n.valueGrad(x, y, g);
      expect(v).toBeCloseTo(n.value(x, y), 6);
      const dx = (n.value(x + h, y) - n.value(x - h, y)) / (2 * h);
      const dy = (n.value(x, y + h) - n.value(x, y - h)) / (2 * h);
      expect(Math.abs(g[0]! - dx)).toBeLessThan(1e-3 * (1 + Math.abs(dx)));
      expect(Math.abs(g[1]! - dy)).toBeLessThan(1e-3 * (1 + Math.abs(dy)));
    }
  });

  it('samples > 5M/s in Node', () => {
    const n = new Simplex2(7);
    const N = 6_000_000;
    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < N; i++) acc += n.value(i * 0.017, i * 0.031);
    const ms = performance.now() - t0;
    expect(N / (ms / 1000)).toBeGreaterThan(5_000_000);
    expect(Number.isFinite(acc)).toBe(true);
  });
});

describe('Simplex3', () => {
  it('stays in [-1,1] over 1e6 samples', () => {
    const n = new Simplex3(7);
    let min = Infinity;
    let max = -Infinity;
    let out = 0;
    for (let i = 0; i < 1_000_000; i++) {
      const v = n.value(i * 0.113, (i % 8191) * 0.211, (i % 6151) * -0.097);
      if (v < -1 || v > 1) out++;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(out).toBe(0);
    expect(min).toBeLessThan(-0.5);
    expect(max).toBeGreaterThan(0.5);
  });

  it('is deterministic and differs across seeds', () => {
    const n = new Simplex3(7);
    const n2 = new Simplex3(7);
    const m = new Simplex3(8);
    let same = 0;
    let diffSum = 0;
    for (let i = 0; i < 20000; i++) {
      const v = n.value(i * 0.113, i * 0.211, i * -0.097);
      expect(v).toBe(n2.value(i * 0.113, i * 0.211, i * -0.097));
      const w = m.value(i * 0.113, i * 0.211, i * -0.097);
      if (v === w) same++;
      diffSum += Math.abs(v - w);
    }
    expect(same).toBeLessThan(200);
    expect(diffSum / 20000).toBeGreaterThan(0.3);
  });

  it('matches analytic gradients against central differences', () => {
    const n = new Simplex3(7);
    const g = new Float32Array(3);
    const h = 1e-4;
    for (let i = 0; i < 200; i++) {
      const x = i * 0.31;
      const y = i * -0.17 + 5;
      const z = i * 0.09 - 3;
      const v = n.valueGrad(x, y, z, g);
      expect(v).toBeCloseTo(n.value(x, y, z), 6);
      const dx = (n.value(x + h, y, z) - n.value(x - h, y, z)) / (2 * h);
      const dy = (n.value(x, y + h, z) - n.value(x, y - h, z)) / (2 * h);
      const dz = (n.value(x, y, z + h) - n.value(x, y, z - h)) / (2 * h);
      expect(Math.abs(g[0]! - dx)).toBeLessThan(1e-3 * (1 + Math.abs(dx)));
      expect(Math.abs(g[1]! - dy)).toBeLessThan(1e-3 * (1 + Math.abs(dy)));
      expect(Math.abs(g[2]! - dz)).toBeLessThan(1e-3 * (1 + Math.abs(dz)));
    }
  });
});

describe('fields', () => {
  const n = new Simplex2(7);

  it('fbm2 stays in [-1,1] with spread', () => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 20000; i++) {
      const v = fbm2(n, i * 0.021, i * 0.013, { octaves: 6 });
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(min).toBeLessThan(-0.2);
    expect(max).toBeGreaterThan(0.2);
  });

  it('ridged2 stays in [0,1]', () => {
    for (let i = 0; i < 20000; i++) {
      const v = ridged2(n, i * 0.021, i * 0.013, { octaves: 5 });
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('warp2 offsets stay bounded and vary', () => {
    const out = new Float32Array(2);
    let moved = 0;
    for (let i = 0; i < 5000; i++) {
      const x = i * 0.37;
      const y = i * -0.11;
      warp2(n, x, y, 0.05, 3, out);
      expect(Math.abs(out[0]! - x)).toBeLessThanOrEqual(3);
      expect(Math.abs(out[1]! - y)).toBeLessThanOrEqual(3);
      if (out[0] !== x || out[1] !== y) moved++;
    }
    expect(moved).toBeGreaterThan(4000);
  });
});
