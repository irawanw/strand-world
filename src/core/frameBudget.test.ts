/* frameBudget.test.ts - the shared rebuild budget's contract (CPU2).
 * What it pins: the deadline moves with beginFrame, `remaining()` agrees with
 * it, and before the first frame the budget is open (+Infinity) so a stream
 * that updates before the loop starts keeps the old per-stream behaviour.
 */
import { describe, expect, it } from 'vitest';
import { createFrameBudget, SpeedShare } from './frameBudget';

describe('createFrameBudget', () => {
  it('is open before the first beginFrame', () => {
    const b = createFrameBudget();
    expect(b.deadline()).toBe(Number.POSITIVE_INFINITY);
    expect(b.remaining()).toBe(Number.POSITIVE_INFINITY);
  });

  it('publishes one deadline per frame and resets it next frame', () => {
    const b = createFrameBudget();
    const t0 = performance.now();
    b.beginFrame(4);
    const d1 = b.deadline();
    expect(d1).toBeGreaterThanOrEqual(t0 + 4);
    expect(d1 - performance.now()).toBeLessThanOrEqual(4);
    // A later, shorter frame moves the deadline EARLIER - consumers that
    // cached the old value would overrun; the interface forbids caching.
    b.beginFrame(1);
    expect(b.deadline()).toBeLessThan(d1);
    expect(b.remaining()).toBeLessThanOrEqual(1);
  });

  it('shares ONE floor allowance across streams and resets it per frame', () => {
    const b = createFrameBudget();
    b.beginFrame(0, 6);
    expect(b.floorLeft()).toBeCloseTo(6, 0);
    // The first stream past the deadline takes the whole allowance...
    b.chargeFloor(6);
    expect(b.floorLeft()).toBeLessThanOrEqual(0);
    // ...so the second stream on the SAME frame must stop (this is what keeps
    // 5 x one 10 ms cell off a single frame).
    b.chargeFloor(1);
    expect(b.floorLeft()).toBeLessThanOrEqual(-1);
    // The next frame is a fresh allowance, not a carried-over debt.
    b.beginFrame(4, 12);
    expect(b.floorLeft()).toBeCloseTo(12, 0);
  });

  it('leaves the floor open before the first beginFrame', () => {
    const b = createFrameBudget();
    expect(b.floorLeft()).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('SpeedShare', () => {
  it('is whole up to plain flight and shrinks with speed beyond it', () => {
    const s = new SpeedShare(80, 0.25), at = (x: number): { x: number; y: number; z: number } => ({ x, y: 0, z: 0 });
    expect(s.next(at(5000), 0.02)).toBe(1);
    expect(s.next(at(5001.2), 0.02)).toBe(1); // 60 m/s
    expect(s.next(at(5004.4), 0.02)).toBeCloseTo(0.5); // 160 m/s
    expect(s.next(at(9000), 0.02)).toBe(0.25);
    expect(s.next(at(9000), 0.02)).toBe(1);
  });
});
