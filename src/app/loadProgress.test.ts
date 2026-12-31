import { readFileSync } from 'node:fs';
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
  it('never runs faster than a glide while loading, whatever ends early', () => {
    const p = newProgress();
    for (let t = 0; t < 40; t += 1 / 60) {
      const before = p.pct;
      stepProgress(p, t < 2 ? 0 : t < 3 ? 1 : t < 4 ? 2 : 3, 1 / 60);
      expect((p.pct - before) * 60).toBeLessThan(15);
    }
  });
  it('goes on from the number the page already shows, which counts at the same pace', () => {
    expect(newProgress(7).pct).toBe(7);
    const p = newProgress(7);
    for (let i = 0; i < 60; i++) stepProgress(p, 0, 1 / 60);
    expect(p.pct).toBeGreaterThan(7.9);
    expect(p.pct).toBeLessThan(9.5);
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain(`data-end="${STAGES[0].endPct}" data-s="${STAGES[0].usualS}"`);
  });
});
