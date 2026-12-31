/* cache.test.ts - OAK3-2e pins for the skeleton codec + memo: a roundtrip keeps links, flags
 * and geometry to f32 precision with attachment EXACT (a child's p0 and its host's p1 were the
 * same number, so they quantise identically - the tree survives checkSkeleton), decode of a
 * full-row tree fits the <= 50 ms load budget (vs the seconds-long build), and growCached
 * builds ONCE per (row, seed, years). */
import { describe, expect, it } from 'vitest';
import { decodeSkeleton, encodeSkeleton, growCached } from './cache';
import { growTo, growToCached } from './grow';
import { checkSkeleton } from './types';
import type { Skeleton } from './types';
import { SOTM_ROW_V1 } from '../../../config/trees/heroRow';

function toy(): Skeleton {
  const mk = (p: Partial<Skeleton['m'][number]>): Skeleton['m'][number] => ({
    parent: -1, main: -1, lat: -1, p0: [0, 0, 0], p1: [0, 1, 0], dir: [0, 1, 0],
    order: 0, year: 0, q: 3.5, v: 2, apicalAlive: true, latAlive: false, ...p,
  });
  return {
    m: [
      mk({ main: 1, lat: 2 }),
      mk({ parent: 0, p0: [0, 1, 0], p1: [0.3, 1.8, 0], year: 2, order: 1, apicalAlive: false, latAlive: true }),
      mk({ parent: 0, p0: [0, 1, 0], p1: [-0.2, 1.7, 0.1], year: 3, order: 1 }),
    ],
  };
}

describe('skeleton codec', () => {
  it('roundtrips links, flags and geometry, and rejects a foreign buffer', () => {
    const sk = toy();
    const back = decodeSkeleton(encodeSkeleton(sk));
    expect(back.m.length).toBe(3);
    back.m.forEach((mm, i) => {
      const src = sk.m[i]!;
      expect([mm.parent, mm.main, mm.lat, mm.order, mm.year]).toEqual([src.parent, src.main, src.lat, src.order, src.year]);
      expect(mm.apicalAlive).toBe(src.apicalAlive);
      expect(mm.latAlive).toBe(src.latAlive);
      mm.p0.forEach((v, k) => expect(Math.abs(v - src.p0[k]!)).toBeLessThan(1e-6));
      mm.p1.forEach((v, k) => expect(Math.abs(v - src.p1[k]!)).toBeLessThan(1e-6));
      expect(Math.abs(Math.hypot(...mm.dir) - 1)).toBeLessThan(1e-6); // dir recomputed, unit
    });
    expect(back.m[1]!.p0).toEqual(back.m[2]!.p0); // attachment quantises EXACTLY the same
    expect(() => decodeSkeleton(new ArrayBuffer(12))).toThrow(/magic/);
  });

  it('a full-row tree survives checkSkeleton after a roundtrip and loads in <= 50 ms', () => {
    const grown = growTo(SOTM_ROW_V1, 4242, 12); // 12 years keeps the test quick; the codec is size-linear
    const bytes = encodeSkeleton(grown.sk);
    const t0 = performance.now();
    const back = decodeSkeleton(bytes);
    const ms = performance.now() - t0;
    expect(back.m.length).toBe(grown.sk.m.length);
    expect(checkSkeleton(back)).toEqual([]);
    expect(ms).toBeLessThan(50);
    expect(bytes.byteLength).toBeLessThan(48 * back.m.length); // 40 B/metamer + header
  });
});

describe('growCached', () => {
  it('builds once per (row, seed, years) and returns the same result', () => {
    let builds = 0;
    const a = growCached(SOTM_ROW_V1, 'k', () => {
      builds++;
      return 7;
    });
    const b = growCached(SOTM_ROW_V1, 'k', () => {
      builds++;
      return 99;
    });
    expect(a).toBe(7);
    expect(b).toBe(7);
    expect(builds).toBe(1);
  });

  it('growToCached equals growTo for the same (row, seed, years)', () => {
    const direct = growTo(SOTM_ROW_V1, 4242, 4);
    const cached = growToCached(SOTM_ROW_V1, 4242, 4);
    expect(JSON.stringify(cached.sk.m)).toBe(JSON.stringify(direct.sk.m));
    expect(growToCached(SOTM_ROW_V1, 4242, 4)).toBe(cached); // same object, no rebuild
  });
});
