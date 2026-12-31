/* rng.test.ts - determinism and distribution of the project-wide rng. */
import { describe, expect, it } from 'vitest';
import { rand, rngStream, hashString } from './rng';

describe('rand', () => {
  it('is deterministic for identical inputs', () => {
    expect(rand(7, 1, 2)).toBe(rand(7, 1, 2));
    expect(rand(0, 0)).toBe(rand(0, 0));
  });

  it('separates seeds, coordinates and arity', () => {
    expect(rand(7, 1)).not.toBe(rand(8, 1));
    expect(rand(7, 1, 2)).not.toBe(rand(7, 2, 1));
    expect(rand(7, 1)).not.toBe(rand(7, 1, 0));
  });

  it('stays in [0,1) and spreads over the range', () => {
    const bins = new Array(8).fill(0);
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const r = rand(7, i);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
      bins[Math.floor(r * 8)]++;
      sum += r;
    }
    for (const b of bins) expect(Math.abs(b - 2500)).toBeLessThan(250);
    expect(Math.abs(sum / 20000 - 0.5)).toBeLessThan(0.02);
  });
});

describe('rngStream', () => {
  it('replays identically for the same (seed, purpose, x, z)', () => {
    const a = rngStream(7, 'grass', 3, -5);
    const b = rngStream(7, 'grass', 3, -5);
    for (let i = 0; i < 50; i++) expect(a()).toBe(b());
  });

  it('never overlaps streams of different purposes or sites', () => {
    const grass = rngStream(7, 'grass', 3, -5);
    const rock = rngStream(7, 'rock', 3, -5);
    const other = rngStream(7, 'grass', 3, -6);
    const seen = new Set([grass(), grass(), grass()]);
    for (let i = 0; i < 10; i++) {
      expect(seen.has(rock())).toBe(false);
      expect(seen.has(other())).toBe(false);
    }
  });
});

describe('hashString', () => {
  it('is stable and distinguishes tags', () => {
    expect(hashString('grass')).toBe(hashString('grass'));
    expect(hashString('grass')).not.toBe(hashString('Glass'));
    expect(hashString('')).not.toBe(hashString('a'));
  });
});
