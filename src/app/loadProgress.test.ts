import { describe, expect, it } from 'vitest';
import { DONE, newProgress, STAGES, stepProgress } from './loadProgress';

describe('loadProgress', () => {
  it('only rises, waits inside a stuck stage, and reaches 100 only when done', () => {
    const p = newProgress();
    let last = 0;
    const run = (stage: number, s: number): void => {
      for (let t = 0; t < s; t += 1 / 60) { stepProgress(p, stage, 1 / 60); expect(p.pct).toBeGreaterThanOrEqual(last); last = p.pct; }
    };
    for (let i = 0; i < DONE; i++) {
      run(i, 120); // far longer than usual
      expect(p.pct).toBeLessThanOrEqual(STAGES[i]!.endPct);
      expect(p.pct).toBeGreaterThan(STAGES[i]!.endPct - 0.5);
    }
    run(DONE, 0.8);
    expect(p.pct).toBe(100);
  });
  it('a stage that ends early glides on, it does not jump', () => {
    const p = newProgress();
    stepProgress(p, 0, 1 / 60);
    const before = p.pct;
    stepProgress(p, 2, 1 / 60);
    expect(p.pct - before).toBeLessThan(3);
  });
});
