/* flowerLab.test.ts - the invariants the flower-lab crops depend on
 * (docs/G10_FLOWERS.md). The lab exists so a crop means "the model changed", so
 * what is tested is the layout: it must fit the one cell that seats it, no head
 * may sit inside another head, the three depth blocks must hold the species the
 * doc names, every size must stay inside its species' real range (a 3 cm head in
 * the single crop means the crop stopped showing the species), and the geometry
 * must not move when the seed does. */
import { describe, expect, it } from 'vitest';
import { FLOWER_LAB_V1, flowerLabCell, flowerLabPlants } from './flowerLab';
import type { ForbSpecies } from '../world/scatter/forbs';
import { FORBS_V1 } from './forbs';

const rows = FLOWER_LAB_V1.rows;
const plants = flowerLabPlants(7);
const table = (s: ForbSpecies) =>
  s === 0
    ? FORBS_V1.species.dandelion
    : s === 1
      ? FORBS_V1.species.daisy
      : s === 2
        ? FORBS_V1.species.yarrow
        : FORBS_V1.species.poppy;
/** the three depth blocks, by the z band the rows were authored in */
const singles = rows.filter((r) => r.zM < -0.3);
const groups = rows.filter((r) => r.zM > -0.3 && r.zM < 0.3);
const mixed = rows.filter((r) => r.zM > 0.3);

describe('flowerLab formation', () => {
  it('one row per plant, in the order the crops assume', () => {
    expect(plants.length).toBe(rows.length);
    expect(rows.length).toBe(singles.length + groups.length + mixed.length);
  });

  it('fits the single clump cell that seats it', () => {
    const cellM = FORBS_V1.window.cellM;
    expect(FLOWER_LAB_V1.maxOffsetM).toBeLessThanOrEqual(cellM / 2);
    for (const r of rows) {
      expect(Math.abs(r.xM)).toBeLessThanOrEqual(FLOWER_LAB_V1.maxOffsetM);
      expect(Math.abs(r.zM)).toBeLessThanOrEqual(FLOWER_LAB_V1.maxOffsetM);
    }
    /* the spot must be the centre of the cell forbSystem stamps, or the
     * formation hangs off the seat plane it is drawn on */
    const { cx, cz } = flowerLabCell();
    expect((cx + 0.5) * cellM).toBe(FLOWER_LAB_V1.spotX);
    expect((cz + 0.5) * cellM).toBe(FLOWER_LAB_V1.spotZ);
  });

  it('keeps every head clear of every other head', () => {
    for (let i = 0; i < plants.length; i++) {
      for (let j = i + 1; j < plants.length; j++) {
        const a = plants[i]!;
        const b = plants[j]!;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        expect(d).toBeGreaterThanOrEqual(((a.headD + b.headD) / 2 + FLOWER_LAB_V1.headClearanceM) * 0.999);
      }
    }
  });

  it('holds the documented blocks: 3 singles, 5 per species, one mixed group', () => {
    expect(singles.map((r) => r.species).sort()).toEqual([0, 1, 2]);
    for (const s of [0, 1, 2] as const) {
      expect(groups.filter((r) => r.species === s).length).toBe(5);
    }
    expect(new Set(mixed.map((r) => r.species)).size).toBe(3);
  });

  it('draws each plant inside its own species range, scaled by its row', () => {
    for (const [i, p] of plants.entries()) {
      const row = rows[i]!;
      const t = table(p.species);
      expect(p.headD).toBeGreaterThanOrEqual(t.headDiamM[0] * row.headScale * 0.999);
      expect(p.headD).toBeLessThanOrEqual(t.headDiamM[1] * row.headScale * 1.001);
      expect(p.stemH).toBeGreaterThanOrEqual(t.stemHeightM[0] * row.stemScale * 0.999);
      expect(p.stemH).toBeLessThanOrEqual(t.stemHeightM[1] * row.stemScale * 1.001);
      expect(p.leafLen).toBeGreaterThanOrEqual(t.leafLenM[0] * row.leafScale * 0.999);
      expect(p.leafLen).toBeLessThanOrEqual(t.leafLenM[1] * row.leafScale * 1.001);
      expect(p.leafN).toBeGreaterThanOrEqual(t.leaves[0]);
      expect(p.leafN).toBeLessThanOrEqual(t.leaves[1]);
      expect(p.stemN).toBeGreaterThanOrEqual(t.stems[0]);
      expect(p.stemN).toBeLessThanOrEqual(t.stems[1]);
    }
  });

  it('is deterministic: the seed moves the colour jitter only', () => {
    expect(flowerLabPlants(7)).toEqual(plants);
    const other = flowerLabPlants(1234);
    for (const [i, p] of other.entries()) {
      const base = plants[i]!;
      expect([p.x, p.z, p.yaw, p.leafN, p.leafLen, p.stemN, p.stemH, p.headD, p.species]).toEqual([
        base.x,
        base.z,
        base.yaw,
        base.leafN,
        base.leafLen,
        base.stemN,
        base.stemH,
        base.headD,
        base.species
      ]);
      expect(p.jit).toBeGreaterThanOrEqual(-1);
      expect(p.jit).toBeLessThanOrEqual(1);
    }
    expect(other.map((p) => p.jit)).not.toEqual(plants.map((p) => p.jit));
  });
});
