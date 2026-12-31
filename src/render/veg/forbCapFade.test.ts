import { describe, expect, it } from 'vitest';
import { capFadeStep, capFadeWindow, type CapFadeCfg } from './forbCapFade';

const C: CapFadeCfg = { farFootM: 14, farM: 22, marginM: 4, inRate: 12, outRate: 2, minM: 4 };

describe('forb cap fade', () => {
  it('rests at farM when the cap cuts nothing', () => {
    expect(capFadeStep(22, Infinity, 0.016, C)).toBe(22);
  });
  it('pulls in toward the cut minus the margin, fast', () => {
    const f = capFadeStep(22, 18, 0.1, C); // target 14, step 1.2
    expect(f).toBeCloseTo(20.8, 5);
    let x = 22;
    for (let i = 0; i < 20; i++) x = capFadeStep(x, 18, 0.1, C);
    expect(x).toBe(14);
  });
  it('grows back slowly, never past farM', () => {
    expect(capFadeStep(14, Infinity, 0.1, C)).toBeCloseTo(14.2, 5);
    let x = 14;
    for (let i = 0; i < 200; i++) x = capFadeStep(x, Infinity, 0.1, C);
    expect(x).toBe(22);
  });
  it('keeps the shrink band width', () => {
    expect(capFadeWindow(22, C)).toEqual([14, 22]);
    expect(capFadeWindow(10, C)).toEqual([2, 10]);
  });
});
