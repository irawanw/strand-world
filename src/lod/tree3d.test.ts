/* Unit tests for the P2a thinning maths: the kept fraction f(d), the bucket
 * cap ramp, and the handover continuity the whole design rests on (g may never
 * jump when a tree moves between buckets). */
import { describe, expect, it } from 'vitest';
import { TREE3D_V1, leafCapEff, leafDrawnFrac, leafKeepF, leafShrinkK } from './tree3d';

const T = TREE3D_V1;
const EDGE = 800; // drawM at scale 1

/** The near/mid/far cap quadruples applyTreeFades writes (lodM = 80). */
const NEAR: [number, number, number, number] = [1, T.capMid, 60, 100];
const MID: [number, number, number, number] = [T.capMid, T.capFar, 280, 320];
// P2e step 3: far used to carry the construction sentinel (1e9, 2e9); applyTreeFades
// now writes the far fade band, so the test mirrors THAT (farLo = EDGE - band).
const FAR: [number, number, number, number] = [T.capFar, T.capFar, 740, 800];

const g = (d: number, cap: readonly [number, number, number, number]): number =>
  leafDrawnFrac(d, cap[0], cap[1], cap[2], cap[3], EDGE, T);

describe('tree3d kept fraction f(d)', () => {
  it('hits its anchors', () => {
    expect(leafKeepF(10, T, EDGE)).toBe(1);
    expect(leafKeepF(T.fullM, T, EDGE)).toBe(1);
    expect(leafKeepF(T.midM, T, EDGE)).toBeCloseTo(T.midF, 5);
    expect(leafKeepF(T.farF_M, T, EDGE)).toBeCloseTo(T.farF, 5);
    expect(leafKeepF(EDGE, T, EDGE)).toBe(0);
  });
  it('never rises with distance', () => {
    let prev = Infinity;
    for (let d = 0; d <= EDGE; d += 5) {
      const f = leafKeepF(d, T, EDGE);
      expect(f, `d=${d}`).toBeLessThanOrEqual(prev + 1e-9);
      prev = f;
    }
  });
});

describe('tree3d bucket caps', () => {
  it('rests at cap before the ramp and lands on capNext at the exit', () => {
    expect(leafCapEff(59, ...NEAR)).toBe(1);
    expect(leafCapEff(100, ...NEAR)).toBeCloseTo(T.capMid, 5);
    expect(leafCapEff(279, ...MID)).toBeCloseTo(T.capMid, 5);
    expect(leafCapEff(320, ...MID)).toBeCloseTo(T.capFar, 5);
    expect(leafCapEff(500, ...FAR)).toBe(T.capFar);
  });
  it('the drawn fraction g is continuous across both bucket edges', () => {
    // the leaving bucket's ramp must equal the entering bucket's value at the
    // exact exit distance, or the crown loses area in one frame (a pop)
    expect(g(100, NEAR)).toBeCloseTo(g(100, MID), 4);
    expect(g(320, MID)).toBeCloseTo(g(320, FAR), 4);
    // and no 1 m step anywhere inside a bucket exceeds the smooth rank band
    for (const [cap, a, b] of [[NEAR, 60, 100], [MID, 100, 320], [FAR, 320, EDGE]] as const) {
      let prev = g(a, cap);
      for (let d = a + 1; d <= b; d++) {
        const now = g(d, cap);
        expect(Math.abs(now - prev), `d=${d}`).toBeLessThanOrEqual(T.rankBand);
        prev = now;
      }
    }
  });
  it('thins to nothing at the draw edge', () => {
    expect(g(EDGE, FAR)).toBe(0);
    expect(g(EDGE + 50, FAR)).toBe(0);
  });
});

describe('tree3d leaf shrink factor k (P2e)', () => {
  // The brief's sweep: every distance to the draw edge, every rank, all three
  // buckets - k never NaN, never negative, never past the area-keep cap.
  const caps: [string, readonly [number, number, number, number]][] = [
    ['near', NEAR], ['mid', MID], ['far', FAR]
  ];
  it('stays finite and <= gainCap for every d and rank', () => {
    let maxK = 0;
    for (const [name, cap] of caps) {
      for (let d = 0; d <= EDGE; d += 1) {
        for (let r = 0; r <= 1.0001; r += 0.01) {
          const k = leafShrinkK(d, r, EDGE, cap, T);
          expect(Number.isFinite(k), `${name} d=${d} rank=${r.toFixed(2)}`).toBe(true);
          expect(k, `${name} d=${d} rank=${r.toFixed(2)}`).toBeGreaterThanOrEqual(0);
          expect(k, `${name} d=${d} rank=${r.toFixed(2)}`).toBeLessThanOrEqual(T.gainCap);
          if (k > maxK) maxK = k;
        }
      }
    }
    expect(maxK).toBeGreaterThan(1); // the area-keep rule does scale leaves up
    expect(maxK).toBeLessThanOrEqual(T.gainCap);
  });
  it('a kept leaf at the far band reaches the cap, a dead one reaches 0', () => {
    expect(leafShrinkK(700, 0, EDGE, FAR, T)).toBeGreaterThan(1);
    expect(leafShrinkK(EDGE, 0.5, EDGE, FAR, T)).toBe(0);
  });
});
