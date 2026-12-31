/* airFade.test.ts - the contract of the aerial fade (R2 FIX.1, planner 04:15).
 * What it guards: the number that switches the crossed-card field off from a plane is
 * EXACTLY 0 at eye level - that single fact is why the c1/h1/f1/m1/tt1 walking plates
 * stay byte-identical after FIX.1, and why golden live stays 0.000 %. It also guards
 * that the fade is measured from the GROUND under the camera (a hill must not trigger
 * it), that live never publishes a value, and that `?rk=AIR` pins 0 for the
 * before/after plate pair. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { armReal } from '../../config/realism';
import { AIR_FADE_V1 } from '../../config/grass/air';
import { airFadeAt, uAir, updateAirFade } from './airFade';

afterEach(() => {
  vi.unstubAllGlobals();
  armReal(false);
  updateAirFade(0, 0);
});

describe('airFade (R2 FIX.1)', () => {
  it('is exactly zero at eye level, so no walking plate moves', () => {
    expect(airFadeAt(1.7, 0)).toBe(0);
    expect(airFadeAt(5.999, 0)).toBe(0);
    expect(airFadeAt(AIR_FADE_V1.nearM, 0)).toBe(0);
  });

  it('is measured from the ground under the camera, not from sea level', () => {
    // aer1 sits at y 174.6 over a crest near y 150: a low flight over high ground.
    expect(airFadeAt(174.6, 172.9)).toBe(0);
    // the same y over the valley floor is a full aerial view.
    expect(airFadeAt(174.6, 40)).toBe(1);
  });

  it('reaches 1 at farM and is monotone across the span', () => {
    expect(airFadeAt(AIR_FADE_V1.farM, 0)).toBe(1);
    expect(airFadeAt(900, 0)).toBe(1);
    let prev = -1;
    for (let h = 0; h <= 40; h += 0.5) {
      const v = airFadeAt(h, 0);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('the span is at least 20 % of the radius it switches off (no sudden pop)', () => {
    expect((AIR_FADE_V1.farM - AIR_FADE_V1.nearM) / AIR_FADE_V1.farM).toBeGreaterThanOrEqual(0.2);
  });

  it('a live page never publishes a value', () => {
    armReal(false);
    updateAirFade(174.6, 40);
    expect(uAir.value).toBe(0);
  });

  it('real publishes the fade, and ?rk=AIR pins it to 0 for the before plate', () => {
    armReal(true);
    updateAirFade(174.6, 40);
    expect(uAir.value).toBe(1);
    updateAirFade(1.7, 0);
    expect(uAir.value).toBe(0);
    updateAirFade(174.6, 40);
    vi.stubGlobal('window', { location: { search: '?rk=AIR' } });
    updateAirFade(174.6, 40);
    expect(uAir.value).toBe(0);
  });

  it('a garbage camera height publishes 0, not NaN into every material', () => {
    armReal(true);
    updateAirFade(NaN, 0);
    expect(uAir.value).toBe(0);
    updateAirFade(174.6, Number.POSITIVE_INFINITY);
    expect(uAir.value).toBe(0);
  });
});
