/* oakSites.test.ts - PT.8a pins: determinism, sea/slope/trail hard rules, and a
 * sane count band against the old fbm policy field (rtlab policyTrees). */
import { describe, expect, it } from 'vitest';
import { oakSites, type OakSitesOpts } from './oakSites';
import { OAK_WOODLAND_LAYER } from '../../config/habitat/compositions/oakWoodland';
import { trailDistanceM, trailShapeOf } from '../habitat/trail';
import type { EcologyRows } from './standEcology';

const ECO: EcologyRows = {
  on: true, keepShares: false, keepSharesTarget: {}, patchM: 200, reliefSpacingM: 240,
  interiorR: 40, age: {}, relief: {}, slopeDeg: {}, interior: {}
};
const FIELDS = { moistureAt: () => 0.5, forestAt: () => 0 };
const OPTS: OakSitesOpts = {
  seed: 7, extent: [-600, -600, 600, 600], stepM: 5.5, patchScaleM: 60,
  layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: Math.PI / 2 },
  seaLevelM: 0, shoreSetbackM: 4, keepMax: 1, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: 0, eco: ECO
};
const flat = { heightAt: () => 100 };

describe('oakSites', () => {
  it('is deterministic: same seed = same bytes', () => {
    const a = oakSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    const b = oakSites(flat, FIELDS, { trail: null, rock: null }, OPTS);
    expect(a.length).toBeGreaterThan(0);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('plants nothing below sea level + shore setback', () => {
    const under = { heightAt: () => -10 };
    expect(oakSites(under, FIELDS, { trail: null, rock: null }, OPTS).length).toBe(0);
  });

  it('plants nothing at slope >= 38 deg', () => {
    const steep = { heightAt: (x: number) => x * 2 };
    expect(oakSites(steep, FIELDS, { trail: null, rock: null }, OPTS).length).toBe(0);
  });

  it('keeps every site out of the trail core', () => {
    const shape = trailShapeOf([{ path: [-200, 0, 200, 0] }],
      { widthMinM: 1, widthMaxM: 1.4, widthWaveM: 0, edgeWidthM: 0, wobbleM: 0 }, 7);
    expect(shape).not.toBeNull();
    const recs = oakSites(flat, FIELDS, { trail: shape, rock: null }, OPTS);
    expect(recs.length).toBeGreaterThan(0);
    for (let i = 0; i < recs.length / 6; i++) {
      const d = trailDistanceM(shape!, recs[i * 6]!, recs[i * 6 + 2]!);
      expect(d).toBeGreaterThanOrEqual(1.2);
    }
  });

  it('density is habitat-only: equal windows 5 km apart match within 10% (PT.8h H5)', () => {
    // No positional falloff may ever come back: two identical windows on flat
    // uniform habitat, one centred on the origin and one 5 km east, must plant
    // the same density (the old fixed-centre taper thinned the far window 14x).
    const west = oakSites(flat, FIELDS, { trail: null, rock: null },
      { ...OPTS, extent: [-600, -600, 600, 600] }).length / 6;
    const east = oakSites(flat, FIELDS, { trail: null, rock: null },
      { ...OPTS, extent: [4400, -600, 5600, 600] }).length / 6;
    expect(west).toBeGreaterThan(0);
    expect(Math.abs(east / west - 1)).toBeLessThan(0.1);
  });

  it('count stays in a sane band vs the old fbm policy field', () => {
    // The old rule, replicated: fbm > 0.5 AND hash3(ix,iz,3) < 0.6 on the same grid.
    const hash3 = (x: number, y: number, s: number): number => {
      let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b) ^ Math.imul(s | 0, 0xc2b2ae35);
      h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15;
      return (h >>> 0) / 4294967296;
    };
    const vnoise = (x: number, z: number, s: number): number => {
      const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
      const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
      const a = hash3(xi, zi, s), b = hash3(xi + 1, zi, s);
      const c = hash3(xi, zi + 1, s), d = hash3(xi + 1, zi + 1, s);
      return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    };
    const fbm = (x: number, z: number, s: number): number => {
      let sum = 0, amp = 0.5, f = 1;
      for (let o = 0; o < 3; o++) { sum += amp * vnoise(x * f, z * f, s + o * 17); f *= 2; amp *= 0.5; }
      return sum / 0.875;
    };
    let oldN = 0;
    const n = Math.ceil(600 / 5.5);
    for (let iz = -n; iz <= n; iz++) for (let ix = -n; ix <= n; ix++) {
      const x = (ix + 0.9 * (hash3(ix, iz, 1) - 0.5)) * 5.5;
      const z = (iz + 0.9 * (hash3(ix, iz, 2) - 0.5)) * 5.5;
      if (x * x + z * z > 600 * 600) continue;
      if (fbm(x / 60, z / 60, 0x50524f4c) > 0.5 && hash3(ix, iz, 3) < 0.6) oldN++;
    }
    const newN = oakSites(flat, FIELDS, { trail: null, rock: null }, OPTS).length / 6;
    console.info(`[oakSites] old fbm field=${oldN} habitat=${newN} ratio=${(newN / oldN).toFixed(2)}`);
    expect(oldN).toBeGreaterThan(0);
    // Flat ground scores 1.0 everywhere, so the new field keeps the patch-modulated
    // share (~0.62 of candidates) vs the old hard gate (0.30): ratio ~2 on flat
    // ground, ~1 on real terrain where the habitat bands bite. Band, not equality.
    expect(newN / oldN).toBeGreaterThan(0.8);
    expect(newN / oldN).toBeLessThan(3.2);
  }, 30000);
});
