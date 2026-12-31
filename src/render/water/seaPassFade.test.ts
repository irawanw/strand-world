import { describe, expect, it } from 'vitest';
import { FADE_S, passWeight } from './seaPassFade';

const DT = 1 / 60;
describe('passWeight', () => {
  it('fades in and out in small steps over FADE_S', () => {
    for (const inRange of [true, false]) {
      let w = inRange ? 0 : 1;
      let frames = 0;
      while (w !== (inRange ? 1 : 0)) {
        const next = passWeight(w, inRange, DT, false);
        expect(Math.abs(next - w)).toBeLessThan(0.02);
        w = next;
        expect(++frames).toBeLessThan(200);
      }
      expect(frames * DT).toBeCloseTo(FADE_S, 1);
    }
  });
  it('takes the final value at once after a teleport', () => {
    expect(passWeight(0, true, DT, true)).toBe(1);
    expect(passWeight(1, false, DT, true)).toBe(0);
  });
  it('holds while the clock stands still or is set back', () => {
    expect(passWeight(0.4, true, 0, false)).toBe(0.4);
    expect(passWeight(0.4, true, -5, false)).toBe(0.4);
  });
});
