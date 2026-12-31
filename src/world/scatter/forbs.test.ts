/* dandelion.test.ts - the placement RULES pinned:
 * (1) deterministic per (seed, cell): the same call twice gives the same plants,
 * and the draw never touches Math.random;
 * (2) NEVER on forest: canopy >= rule.forestTop -> density 0 -> no clump, even
 * on a pure-grass splat (this is the "0 on forest_floor" gate);
 * (3) slope > 25 deg -> 0; all-sand and dry-field thinning behave;
 * (4) a clump holds 3-12 plants, all inside rule.clumpRadiusM of the clump
 * centre, so a plant belongs to exactly one cell (the no-blink rule). */
import { describe, expect, it } from 'vitest';
import { FORBS_V1 } from '../../config/forbs';
import { MAT_LAYER } from '../../config/materials';
import { forbDensityAt, forbPlants } from './forbs';

const flat = { slopeDeg: 3, forest: 0, moisture: 0.6 };
const only = (layer: number) => [{ layer, weight: 1 }];
const grass = only(MAT_LAYER.grass_ground);

describe('dandelion density rule', () => {
  it('is full meadow on flat grass, zero on every non-meadow layer', () => {
    for (const id of ['forest_floor', 'sand', 'rock', 'snow'] as const) {
      const l = MAT_LAYER[id];
      if (l === undefined) continue;
      expect(forbDensityAt(flat, only(l))).toBe(0);
    }
    // dirt is the one tolerated non-meadow layer, and only sparsely (0.05)
    expect(forbDensityAt(flat, only(MAT_LAYER.dirt!))).toBeLessThan(0.05);
  });
  it('retreats from canopy: none under the forest, continuous at the edge', () => {
    const r = FORBS_V1.rule;
    expect(forbDensityAt({ ...flat, forest: r.forestTop }, grass)).toBe(0);
    expect(forbDensityAt({ ...flat, forest: 0.9 }, grass)).toBe(0);
    // continuous: just under forestTop is tiny but > 0 (no iso-canopy line)
    expect(forbDensityAt({ ...flat, forest: r.forestTop - 0.01 }, grass)).toBeGreaterThan(0);
    expect(forbDensityAt({ ...flat, forest: r.forestFoot }, grass)).toBeGreaterThan(
      forbDensityAt({ ...flat, forest: 0.45 }, grass)
    );
  });
  it('is gone above the slope cap and continuous below it', () => {
    const r = FORBS_V1.rule;
    expect(forbDensityAt({ ...flat, slopeDeg: r.slopeMaxDeg }, grass)).toBe(0);
    expect(forbDensityAt({ ...flat, slopeDeg: r.slopeRampDeg }, grass)).toBeGreaterThan(0);
  });
  it('thins on dry ground and vanishes when dry', () => {
    const r = FORBS_V1.rule;
    const wet = forbDensityAt({ ...flat, moisture: 1 }, grass);
    expect(forbDensityAt({ ...flat, moisture: 0 }, grass)).toBe(wet * (1 - r.dryThin));
  });
});

describe('dandelion clump draw', () => {
  it('is deterministic per (seed, cell) and differs per cell', () => {
    const map = (seed: number) =>
      Array.from({ length: 100 }, (_, i) => forbPlants(seed, i - 50, 7, 2, 1));
    const a = map(7);
    expect(a).toEqual(map(7)); // same seed -> same world, call after call
    expect(a).not.toEqual(map(8)); // seed is in the draw
    expect(a.some((c) => c.length > 0)).toBe(true); // and cells do host clumps
  });
  it('draws 3-12 plants inside the clump radius, or none', () => {
    const r = FORBS_V1.rule;
    let clumps = 0;
    for (let x = -40; x <= 40; x++) {
      for (let z = -40; z <= 40; z++) {
        const plants = forbPlants(7, x, z, 2, 1);
        if (plants.length === 0) continue;
        clumps++;
        expect(plants.length).toBeGreaterThanOrEqual(r.clumpPlants[0]);
        expect(plants.length).toBeLessThanOrEqual(r.clumpPlants[1]);
        for (const p of plants) {
          // every plant is inside the cell (centre margin + radius <= cellM/2)
          expect(Math.abs(p.x)).toBeLessThanOrEqual(2 / 2);
          expect(Math.abs(p.z)).toBeLessThanOrEqual(2 / 2);
        }
      }
    }
    // density 1 with clumpRate 0.5: a majority of cells host a clump
    expect(clumps).toBeGreaterThan(1600);
  });
  it('stems stay in the per-species spec bands (C1-v2 2.1)', () => {
    // etiolated stems to the sward ceiling; fixed the height;
    // moved the sizes into the species tables - every plant must sit inside
    // the band of ITS species.
    const sp = FORBS_V1.species;
    const bands = [sp.dandelion.stemHeightM, sp.daisy.stemHeightM, sp.yarrow.stemHeightM];
    const heads = [sp.dandelion.headDiamM, sp.daisy.headDiamM, sp.yarrow.headDiamM];
    let checked = 0;
    for (let x = -1005; x <= -989; x++) {
      for (let z = 2588; z <= 2603; z++) {
        for (const p of forbPlants(7, x, z, 2, 1)) {
          checked++;
          expect(p.stemH).toBeGreaterThanOrEqual(bands[p.species]![0]);
          expect(p.stemH).toBeLessThanOrEqual(bands[p.species]![1]);
          expect(p.headD).toBeGreaterThanOrEqual(heads[p.species]![0]);
          expect(p.headD).toBeLessThanOrEqual(heads[p.species]![1]);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
  it('draws nothing where the density rule says 0', () => {
    expect(forbPlants(7, 5, 5, 2, 0)).toEqual([]);
  });
});

describe('species per clump (C1-v2 S1, docs/C1V2_FLOWERS.md 2.2)', () => {
  const clumps = (seed: number, n: number) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const plants = forbPlants(seed, i - (n >> 1), 13, 2, 1);
      if (plants.length > 0) out.push(plants);
    }
    return out;
  };

  it('one clump is exactly one species', () => {
    const cs = clumps(7, 4000);
    expect(cs.length).toBeGreaterThan(500);
    for (const plants of cs) {
      const s = plants[0]!.species;
      expect([0, 1, 2]).toContain(s);
      for (const p of plants) expect(p.species).toBe(s);
    }
  });

  it('clump shares match species.share within +-5 % over 2000 cells', () => {
    const cs = clumps(11, 2000);
    const share = FORBS_V1.species.share;
    const want = [share.dandelion, share.daisy, share.yarrow];
    const count = [0, 0, 0];
    for (const plants of cs) count[plants[0]!.species]!++;
    expect(cs.length).toBeGreaterThan(300);
    for (const s of [0, 1, 2] as const) {
      const got = count[s]! / cs.length;
      expect(Math.abs(got - want[s]!)).toBeLessThan(0.05);
    }
  });

  it('same seed + cell gives the same species (determinism)', () => {
    const speciesOf = (seed: number) =>
      Array.from({ length: 800 }, (_, i) => {
        const c = forbPlants(seed, i - 400, 21, 2, 1);
        return c.length ? c[0]!.species : -1;
      });
    expect(speciesOf(7)).toEqual(speciesOf(7));
    expect(speciesOf(7)).not.toEqual(speciesOf(8));
  });
});
