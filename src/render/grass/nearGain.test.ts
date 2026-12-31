/* nearGain.test.ts - the `?gNearD=1` kind transform (config/grass/nearDensity.ts).
 * Why this matters: the blade MATERIAL derives uBladesNear (the rank gate) from
 * the SAME transformed kind the geometry gets; if the transform broke the
 * ratio invariant, extra instances would rank-discard and the arm would draw a
 * silently thinner field (measured once: byte-identical plates). So: identity
 * when OFF, exact slot count, and every tier keeps its share of the slots. */
import { describe, expect, it } from 'vitest';
import { GRASS_V1 } from '../../config/grass';
import { NEARD_V1, nearGain } from '../../config/grass/nearDensity';

describe('nearGain (?gNearD)', () => {
  it('is the identity (same object) when OFF', () => {
    expect(nearGain(GRASS_V1.grass, false)).toBe(GRASS_V1.grass);
  });

  it('ON sets the slot count and keeps every tier share within rounding', () => {
    const c = GRASS_V1.grass;
    const g = nearGain(c, true);
    expect(g.bladesNear).toBe(NEARD_V1.slots);
    for (let i = 0; i < c.tiers.length; i++) {
      const before = c.tiers[i]!.blades / c.bladesNear;
      const after = g.tiers[i]!.blades / g.bladesNear;
      expect(Math.abs(after - before)).toBeLessThan(1 / g.bladesNear + 1e-9);
    }
  });

  it('ON changes only slot counts, never the tuning fields', () => {
    const g = nearGain(GRASS_V1.grass, true);
    expect(g.heightMinM).toBe(GRASS_V1.grass.heightMinM);
    expect(g.widthMinM).toBe(GRASS_V1.grass.widthMinM);
    expect(g.farM).toBe(GRASS_V1.grass.farM);
    expect(g.tiers.map((t) => t.distM)).toEqual(GRASS_V1.grass.tiers.map((t) => t.distM));
  });
});
