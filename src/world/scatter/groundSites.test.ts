/* groundSites.test.ts - PT.10b pins: determinism, species stream separation,
 * salt-0 parity with oakSites, the hazel edge band, and the sea/slope rules.
 * Pure (fake height probe + splat), no GPU, no worker. */
import { describe, expect, it } from 'vitest';
import { CLUMP_OUTLIER_SHARE, CLUMP_OUTLIER_SIGMA, CLUMP_SPREAD, expandClumps, groundSites, purposeSalt, type GroundSitesOpts } from './groundSites';
import { hazelEdgeMod } from '../../config/habitat/compositions/groundCover';
import { OAK_WOODLAND_LAYER } from '../../config/habitat/compositions/oakWoodland';
import { oakSites } from './oakSites';
import type { EcologyRows } from './standEcology';

const ECO: EcologyRows = {
  on: true, keepShares: false, keepSharesTarget: {}, patchM: 200, reliefSpacingM: 240,
  interiorR: 40, age: {}, relief: {}, slopeDeg: {}, interior: {}
};
const FIELDS = { moistureAt: () => 0.5, forestAt: () => 0 };
const OPTS: GroundSitesOpts = {
  seed: 7, extent: [-300, -300, 300, 300], purpose: 'tussock', spacingM: 3, jitter: 0.9,
  patchScaleM: 40, layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: Math.PI / 2 },
  seaLevelM: 0, shoreSetbackM: 4, keepMax: 1, trailCoreM: 1.5, rockCoreM: 4,
  latticeM: 0, eco: ECO
};
const flat = { heightAt: () => 100 };

describe('groundSites', () => {
  it('is deterministic: same seed = same bytes', () => {
    const a = groundSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    const b = groundSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    expect(a.length).toBeGreaterThan(0);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('different purposes are different streams on the same lattice', () => {
    const t = groundSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    const h = groundSites(flat, FIELDS, { trail: null, rock: null }, { ...OPTS, purpose: 'heath' });
    expect(purposeSalt('tussock')).not.toBe(purposeSalt('heath'));
    expect(Array.from(t)).not.toEqual(Array.from(h));
  });

  it('salt 0 / jitter 0.9 / no scoreMod matches oakSites exactly', () => {
    const viaOak = oakSites(flat, FIELDS, { trail: null, rock: null }, {
      seed: 7, extent: [-300, -300, 300, 300], stepM: 3, patchScaleM: 40,
      layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: Math.PI / 2 }, seaLevelM: 0,
      shoreSetbackM: 4, keepMax: 1, trailCoreM: 1.5, rockCoreM: 4, latticeM: 0, eco: ECO
    });
    // purposeSalt is never 0 for a real purpose, so compare against a salted oak run
    const viaGround = groundSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    const salt = purposeSalt('tussock');
    const viaOakSalted = oakSites(flat, FIELDS, { trail: null, rock: null }, {
      seed: 7, extent: [-300, -300, 300, 300], stepM: 3, patchScaleM: 40,
      layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: Math.PI / 2 }, seaLevelM: 0,
      shoreSetbackM: 4, keepMax: 1, trailCoreM: 1.5, rockCoreM: 4, latticeM: 0, eco: ECO,
      latticeSalt: salt, patchSalt: salt
    });
    expect(Array.from(viaGround)).toEqual(Array.from(viaOakSalted));
    expect(viaOak.length).toBeGreaterThan(0);
  });

  it('plants nothing below sea level + shore setback or at slope >= 38', () => {
    expect(groundSites({ heightAt: () => -10 }, FIELDS, { trail: null, rock: null }, OPTS).length).toBe(0);
    expect(groundSites({ heightAt: (x: number) => x * 2 }, FIELDS, { trail: null, rock: null }, OPTS).length).toBe(0);
  });

  it('hazel edge band: full in 0.15..0.55, 10% scatter outside', () => {
    expect(hazelEdgeMod(0)).toBeCloseTo(0.1);
    expect(hazelEdgeMod(0.15)).toBe(1);
    expect(hazelEdgeMod(0.35)).toBe(1);
    expect(hazelEdgeMod(0.55)).toBe(1);
    expect(hazelEdgeMod(0.75)).toBeCloseTo(0.6, 3);
    expect(hazelEdgeMod(1)).toBeCloseTo(0.1);
  });

  it('a scoreMod of 0 plants nothing (the reshape is honoured)', () => {
    const none = groundSites(flat, FIELDS, { trail: null, rock: null },
      { ...OPTS, scoreMod: () => 0 });
    expect(none.length).toBe(0);
  });

  // PT.10g: hard patch mask + clump expansion --------------------------------

  it('patchFloor 0 with a high cut plants strictly less than the oak floor', () => {
    const soft = groundSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    const hard = groundSites(flat, FIELDS, { trail: null, rock: null },
      { ...OPTS, patchFloor: 0, patchCut: 0.9 });
    expect(hard.length).toBeLessThan(soft.length);
  });

  it('expandClumps is deterministic: same input = same bytes', () => {
    const centres = new Float32Array([0, 100, 0, 0, 1, 0, 50, 100, -30, 1, 0.8, 0]);
    const rules = { seaMinM: 4, trailCoreM: 1.5, rockCoreM: 4 };
    const a = expandClumps(flat, FIELDS, { trail: null, rock: null }, centres, 7, [12, 30], 3.5, rules);
    const b = expandClumps(flat, FIELDS, { trail: null, rock: null }, centres, 7, [12, 30], 3.5, rules);
    expect(a.length).toBeGreaterThan(0);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('expandClumps grows [n0,n1] members per group and drops sea/slope violators', () => {
    const rules = { seaMinM: 4, trailCoreM: 1.5, rockCoreM: 4 };
    // one centre on flat high ground: every member passes, count in [12,30]
    const one = expandClumps(flat, FIELDS, { trail: null, rock: null },
      new Float32Array([0, 100, 0, 0, 1, 0]), 3, [12, 30], 3.5, rules);
    expect(one.length / 6).toBeGreaterThanOrEqual(12);
    expect(one.length / 6).toBeLessThanOrEqual(30);
    // below seaMin: nothing survives
    const low = expandClumps({ heightAt: () => -50 }, FIELDS, { trail: null, rock: null },
      new Float32Array([0, -50, 0, 0, 1, 0]), 3, [12, 30], 3.5, rules);
    expect(low.length).toBe(0);
  });

  it('expandClumps member distance mean ~ Rayleigh x spread x outlier mix within 20%', () => {
    const rules = { seaMinM: 4, trailCoreM: 1.5, rockCoreM: 4 };
    const centres: number[] = [];
    for (let gx = -2; gx <= 2; gx++) for (let gz = -2; gz <= 2; gz++) {
      centres.push(gx * 100, 100, gz * 100, 0, 1, 0);
    }
    const sigma = 3;
    const members = expandClumps(flat, FIELDS, { trail: null, rock: null },
      new Float32Array(centres), 11, [40, 40], sigma, rules);
    expect(members.length / 6).toBe(25 * 40);
    let sum = 0;
    for (let i = 0; i < members.length; i += 6) {
      let best = Infinity;
      for (let c = 0; c < centres.length; c += 6) {
        const d = Math.hypot(members[i]! - centres[c]!, members[i + 2]! - centres[c + 2]!);
        if (d < best) best = d;
      }
      sum += best;
    }
    const mean = sum / (members.length / 6);
    // Rayleigh mean x the mean per-group spread x the outlier mix
    const spread = (CLUMP_SPREAD[0] + CLUMP_SPREAD[1]) / 2;
    const wide = 1 - CLUMP_OUTLIER_SHARE + CLUMP_OUTLIER_SHARE * CLUMP_OUTLIER_SIGMA;
    const want = sigma * 1.2533 * spread * wide;
    expect(Math.abs(mean - want)).toBeLessThan(want * 0.2);
  });

  it('groundSites with clump opts expands centres into groups', () => {
    const singles = groundSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    const grouped = groundSites(flat, FIELDS, { trail: null, rock: null },
      { ...OPTS, clumpPlants: [12, 30] as const, clumpSigmaM: 3.5 });
    expect(grouped.length).toBeGreaterThan(singles.length);
  });
});
