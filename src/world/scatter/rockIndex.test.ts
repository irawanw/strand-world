/* rockIndex.test.ts - "how far to the nearest rock" agrees with the rocks that
 * are actually placed (docs/G13_HABITAT.md 4 H4).
 * Purpose: the flower ring stands or falls on this one number, and the danger is
 * not the arithmetic - it is the index answering from a DIFFERENT set of stones
 * than the renderer draws, or a cell-box rejection quietly skipping the cell a
 * rock sits in. So the test compares the index against a brute-force scan over
 * every cell in reach, on the real rock generator, and separately pins that the
 * cache is only a cache.
 * Inputs: none (a flat dry bench at 20 m, so the rock rules have something to
 * place, and a two-stone stub source for the cache rows).
 * Outputs: the unit rows `npm run check` runs.
 * Invariants: same seed twice -> same answers; the index never invents a rock
 * (a point with no stone inside `reachM` answers Infinity, not a far number),
 * because the skirt treats a finite distance as "ring here".
 * How to change safely: if `CellScatter.generateCell` ever becomes order- or
 * state-dependent, this test still passes - it is the RENDERER that reads the
 * same cells, so keep the index reading through `generateCell` and never from a
 * copy of the placement rule. */
import { SCATTER_V1 } from '../../config/scatter';
import { describe, expect, it } from 'vitest';
import { createRockIndex, type RockSource } from './rockIndex';
import { createRockScatter } from './flora';
import { I_X, I_Z, INSTANCE_STRIDE, type ScatterProbe } from './scatter';

/** Dry open ground: above sea and no canopy. */
const DRY_FIELDS = { moistureAt: () => 0.5, forestAt: () => 0 };

/** A 24-degree fall toward +x, metres. The ground CANNOT be level: the rock rule
 * lets nothing root on a flat meadow (scatter.test.ts pins that), and a rock index
 * over an empty hillside would prove nothing. */
function scree(deg: number): ScatterProbe['height'] {
  const g = Math.tan((deg * Math.PI) / 180);
  const h = (x: number) => 60 - g * x;
  return {
    heightAt: (x) => h(x),
    cutsAt: (x, _z, out, o = 0) => {
      const y = h(x);
      out[o] = y;
      out[o + 1] = y;
      out[o + 2] = y;
    }
  };
}

const PROBE: ScatterProbe = { height: scree(24), fields: DRY_FIELDS, seaLevelM: 0 };

const cfg = { cellM: 8, maxPerCell: SCATTER_V1.rock.maxPerCell, reachM: 1.5 };

/** Every rock in cells [lo, hi] as [x, z], by walking the same cells. */
function brute(
  scatter: ReturnType<typeof createRockScatter>,
  lo: number,
  hi: number
): readonly (readonly [number, number])[] {
  const buf = new Float32Array(cfg.maxPerCell * INSTANCE_STRIDE);
  const found: (readonly [number, number])[] = [];
  for (let ix = lo; ix <= hi; ix++) {
    for (let iz = lo; iz <= hi; iz++) {
      const n = scatter.generateCell(ix, iz, buf, 0);
      for (let k = 0; k < n; k++) {
        const b = k * INSTANCE_STRIDE;
        found.push([buf[b + I_X]!, buf[b + I_Z]!] as const);
      }
    }
  }
  return found;
}

describe('createRockIndex over the real generator', () => {
  const scatter = createRockScatter(7, 1, [{ heightM: 1, acrossM: 2 }], PROBE);
  const rocks = brute(scatter, 0, 7);
  /* the truth set is a WIDER walk than the sampled cells: a rock one cell
   * outside the sample block is still within reach of a point inside it, and the
   * index is right to find it. */
  const wider = brute(scatter, -2, 9);

  it('finds the stones a cell walk finds', () => {
    expect(rocks.length).toBeGreaterThan(0);
  });

  it('answers the brute-force nearest, cell rejection or not', () => {
    const index = createRockIndex(scatter, cfg);
    for (const [x, z] of rocks) {
      for (const [dx, dz] of [[0, 0], [0.4, -0.3], [1.2, 1.2], [3, -4]] as const) {
        const px = x + dx;
        const pz = z + dz;
        const truth = Math.min(...wider.map((r) => Math.hypot(r[0] - px, r[1] - pz)));
        const got = index.distanceM(px, pz);
        if (truth > cfg.reachM) expect(got).toBe(Number.POSITIVE_INFINITY);
        else expect(got).toBeCloseTo(truth, 6);
      }
    }
  });

  it('invents nothing between the stones', () => {
    const index = createRockIndex(scatter, cfg);
    /* a point 40 m off in an empty direction cannot be within a 1.5 m ring */
    expect(index.distanceM(4000, 4000)).toBe(Number.POSITIVE_INFINITY);
  });

  it('answers the same number from two indexes on one seed', () => {
    const a = createRockIndex(scatter, cfg);
    const b = createRockIndex(createRockScatter(7, 1, [{ heightM: 1, acrossM: 2 }], PROBE), cfg);
    for (const [x, z] of rocks.slice(0, 8)) {
      expect(a.distanceM(x + 0.5, z)).toBe(b.distanceM(x + 0.5, z));
    }
  });
});

describe('the cell cache', () => {
  const stones: readonly (readonly [number, number])[] = [
    [1, 1],
    [5, -2]
  ];
  const cellOf = (v: number) => Math.floor(v / cfg.cellM);

  /** two stones, wherever their cells are; counts every generation */
  function stub(calls: number[]): RockSource {
    return {
      generateCell(ix, iz, out, offset) {
        calls.push(1);
        let n = 0;
        for (const [x, z] of stones) {
          if (cellOf(x) !== ix || cellOf(z) !== iz) continue;
          const b = offset + n * INSTANCE_STRIDE;
          out[b + I_X] = x;
          out[b + I_Z] = z;
          n++;
        }
        return n;
      }
    };
  }

  it('measures to the stone it was given', () => {
    const index = createRockIndex(stub([]), cfg);
    expect(index.distanceM(1, 1)).toBe(0);
    expect(index.distanceM(1.5, 1)).toBeCloseTo(0.5);
    expect(index.distanceM(5, -2)).toBe(0);
    expect(index.distanceM(3, 3)).toBe(Number.POSITIVE_INFINITY);
  });

  it('walks a cell once, not once per blade', () => {
    const calls: number[] = [];
    const index = createRockIndex(stub(calls), cfg);
    expect(index.distanceM(1, 1)).toBe(0);
    const afterFirst = calls.length;
    expect(afterFirst).toBeGreaterThan(0);
    for (let i = 0; i < 50; i++) expect(index.distanceM(1 + i * 0.01, 1)).toBeGreaterThanOrEqual(0);
    expect(calls.length).toBe(afterFirst);
    expect(index.cells()).toBe(afterFirst);
  });
});
