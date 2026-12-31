/* deepenGullies.test.ts - gullies deepen only where the survey has them (user 12-30:
 * "not even spread, not all slopes have to have gullies"). */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { deepenGullies } from './deepenGullies';
import { bakeGullies, prepareDem } from './demMap';
import { GULLY_DEEPEN_V1 } from '../../config/ground/erosion';

const N = 96;
const CELL = 15.625;
const grid = (f: (i: number, j: number) => number): Float32Array =>
  Float32Array.from({ length: N * N }, (_, k) => f(k % N, Math.floor(k / N)));
const mid = 48 * N + 48;
const run = (g: Float32Array) => deepenGullies(g, N, CELL, 0, GULLY_DEEPEN_V1);

describe('deepenGullies', () => {
  it('keeps flat ground and the shore band exactly as surveyed', () => {
    const flat = grid((i) => 60 + Math.sin(i) * 2);
    expect(run(flat)).toEqual(flat);
    const shore = grid((i, j) => 1 + ((i + j) % 3));
    expect(run(shore)).toEqual(shore);
  });

  it('leaves a smooth steep slope bare', () => {
    const plane = grid((_, j) => 100 + j * 8);
    const r = run(plane);
    expect(Math.abs(r[mid]! - plane[mid]!)).toBeLessThan(0.01);
  });

  it('cuts a real gully deeper', () => {
    const g = grid((i, j) => 100 + j * 8 - 12 * Math.exp(-(((i - 48) / 1.5) ** 2)));
    const r = run(g);
    expect(r[mid]!).toBeLessThan(g[mid]! - 5);
  });

  it('a baked file loads to the same bytes as a raw one, and is never cut twice', () => {
    const b = readFileSync('public/dem/isafjordur.bin');
    const raw = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    const baked = bakeGullies(raw);
    expect(baked.byteLength).toBe(raw.byteLength + 4);
    expect(bakeGullies(baked)).toBe(baked);
    expect(Buffer.from(prepareDem(baked)).equals(Buffer.from(prepareDem(raw)))).toBe(true);
  }, 20000);
});
