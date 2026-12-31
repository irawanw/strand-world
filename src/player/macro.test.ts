/* macro.test.ts - the macro target curve (docs/realism/R0_baseline.md CP0.4).
 * What it guards: `macroTarget` is the ONLY thing that decides when a macro term is on, so
 * the two stances must land on 1 and 0 exactly and the band between must ease - a curve that
 * saturates early would switch parallax on mid-crouch, which is the pop the no-pop rule bans.
 * How to change safely: the band lives in config/realism.ts `macro`; change the numbers there
 * and this file's asserts move with them, because they are stated against the config, not
 * against literals. */
import { describe, expect, it } from 'vitest';
import { macroTarget } from './player';
import { REAL_V1 } from '../config/realism';

describe('macroTarget (RL0.4)', () => {
  const cfg = REAL_V1.macro;
  it('is fully on at or below eyeMaxM', () => {
    expect(macroTarget(cfg.eyeMaxM - 0.1, cfg)).toBe(1);
    expect(macroTarget(0, cfg)).toBe(1);
  });
  it('is fully off at or above eyeMinOffM', () => {
    expect(macroTarget(cfg.eyeMinOffM + 0.4, cfg)).toBe(0);
    expect(macroTarget(1.7, cfg)).toBe(0); // the standing eye
  });
  it('eases inside the band, closer to crouched the lower the eye', () => {
    const mid = macroTarget(1.1, cfg);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(macroTarget(1.0, cfg)).toBeGreaterThan(mid);
  });
});
