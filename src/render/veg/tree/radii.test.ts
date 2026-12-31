/* radii.test.ts - the pipe model, hand-computed: a terminal internode is tipRadiusM; ONE
 * child passes its radius EXACTLY (no float drift through pow); two equal children at n = 2
 * give sqrt(2) * r (the review's pin); radius never decreases toward the root, because every
 * node's pipe is the sum of what it carries. */
import { describe, expect, it } from 'vitest';
import { pipeRadii } from './radii';
import type { RadiiRow } from './radii';
import type { Metamer, Skeleton } from './types';

const ROW: RadiiRow = { pipeN: 2, tipRadiusM: 0.01 };

function mm(p: Partial<Metamer>): Metamer {
  return {
    parent: -1, main: -1, lat: -1, p0: [0, 0, 0], p1: [0, 1, 0], dir: [0, 1, 0],
    order: 0, year: 0, q: 0, v: 0, apicalAlive: true, latAlive: true, ...p,
  };
}

describe('pipeRadii', () => {
  it('a lone metamer is terminal: exactly tipRadiusM', () => {
    const r = pipeRadii({ m: [mm({})] }, ROW);
    expect(r.r[0]!).toBeCloseTo(ROW.tipRadiusM, 6); // Float32 storage
  });

  it('one child passes its radius exactly, at any pipeN', () => {
    const sk: Skeleton = { m: [mm({ main: 1 }), mm({ parent: 0, main: 2, order: 0 }), mm({ parent: 1, order: 0 })] };
    for (const n of [2, 2.3, 3]) {
      const r = pipeRadii(sk, { pipeN: n, tipRadiusM: 0.01 });
      expect(r.r[1]).toBe(r.r[2]); // the middle is EXACTLY its child, not pow-drift
      expect(r.r[0]).toBe(r.r[1]);
    }
  });

  it('two equal children at n = 2 give sqrt(2) * r', () => {
    const sk: Skeleton = { m: [mm({ main: 1, lat: 2 }), mm({ parent: 0 }), mm({ parent: 0 })] };
    const r = pipeRadii(sk, ROW);
    expect(r.r[0]!).toBeCloseTo(Math.SQRT2 * ROW.tipRadiusM, 6); // Float32 storage
  });

  it('the hub of a two-level fork: sqrt of the sum of squares', () => {
    // 0 -> main 1 (forks to 3,4) and lat 2 (terminal).
    const sk: Skeleton = {
      m: [
        mm({ main: 1, lat: 2 }),
        mm({ parent: 0, main: 3, lat: 4 }),
        mm({ parent: 0 }),
        mm({ parent: 1 }),
        mm({ parent: 1 }),
      ],
    };
    const r = pipeRadii(sk, ROW);
    const fork = ROW.tipRadiusM * Math.SQRT2; // node 1 carries two terminals
    expect(r.r[1]!).toBeCloseTo(fork, 6);
    expect(r.r[0]!).toBeCloseTo(Math.hypot(fork, ROW.tipRadiusM), 6);
  });

  it('radius never decreases toward the root, and every pipe is positive', () => {
    const sk: Skeleton = {
      m: [
        mm({ main: 1, lat: 2 }),
        mm({ parent: 0, main: 3, lat: 4 }),
        mm({ parent: 0, main: 5 }),
        mm({ parent: 1 }),
        mm({ parent: 1 }),
        mm({ parent: 2 }),
      ],
    };
    const r = pipeRadii(sk, ROW);
    for (let i = 0; i < sk.m.length; i++) {
      expect(r.r[i]!).toBeGreaterThan(0);
      const m = sk.m[i]!;
      for (const c of [m.main, m.lat]) if (c >= 0) expect(r.r[i]!).toBeGreaterThanOrEqual(r.r[c]!);
    }
  });

  it('a shed hub thins: the same node with one child left is smaller', () => {
    const full: Skeleton = { m: [mm({ main: 1, lat: 2 }), mm({ parent: 0 }), mm({ parent: 0 })] };
    const rFull = pipeRadii(full, ROW);
    full.m[0]!.lat = -1; // the lateral was shed; compaction would follow but is not radii's job
    const rCut = pipeRadii(full, ROW);
    expect(rCut.r[0]!).toBeLessThan(rFull.r[0]!);
    expect(rCut.r[0]!).toBe(rFull.r[1]); // down to the single surviving pipe
  });
});
