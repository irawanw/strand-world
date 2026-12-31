/* hashContract.test.ts - the contract between the GLSL integer hash and its TSL twin.
 * The two backends must produce the SAME field (a `?gpu=webgpu` plate has to match its
 * WebGL twin), so the algorithm is pinned here: deterministic, in [0,1), decorrelated at
 * world-scale cell indices, and exact across the 16-bit wrap. */
import { describe, expect, it } from 'vitest';
import { hash22Cpu, hashMixInts } from './hashContract';

describe('integer hash (shared by hash.glsl and hashTsl)', () => {
  it('is deterministic and inside [0,1)', () => {
    const cells: Array<[number, number]> = [[0, 0], [1, 0], [0, 1], [17, -23], [65535, 65535], [-1, -1]];
    for (const [cx, cy] of cells) {
      const a = hash22Cpu(cx, cy);
      expect(a).toEqual(hash22Cpu(cx, cy));
      for (const v of a) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
      }
    }
  });

  it('decorrelates neighbouring cells (the property the sin-hash lost)', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 64; i++) {
      for (let j = 0; j < 64; j++) seen.add(Math.round(hash22Cpu(30000 + i, 12000 + j)[0]! * 1e6));
    }
    expect(seen.size).toBeGreaterThan(4000);
  });

  it('wraps the cell into 16 bits (exact uint32 arithmetic everywhere)', () => {
    expect(hashMixInts(65536 + 3, 7)).toEqual(hashMixInts(3, 7));
    expect(hashMixInts(-1, 5)).toEqual(hashMixInts(65535, 5));
  });

  it('the two channels differ', () => {
    const [x, y] = hash22Cpu(12, 34);
    expect(x).not.toEqual(y);
  });
});
