/* flowerField.test.ts - the meadow COMPOSITION rules pinned
 * (docs/G10_FLOWERS.md "The rule", the F1 acceptance list):
 * (1) the OFF switch: enabled:false answers [0,0,0] and -1, and forbPlants with
 *     an OFF composition draws EXACTLY the old fixed-share clump (this is what
 *     protects the golden shots until F4);
 * (2) determinism and ranges: same (seed, x, z) -> same weights, all in 0..1;
 * (3) a PARKED species (yarrow) is never picked, so it can never be baked or
 *     drawn - the "share yarrow 0" rule;
 * (4) the habitat bands reject the wrong terrain (steep slope, dry, crest);
 * (5) the drift reads as a RIBBON: on a 12-degree slope the mask is at least
 *     3x as long as wide (the doc's target), because height is the noise's
 *     middle axis and the band therefore follows the contour;
 * (6) outside a drift the straggler term keeps the weight strictly positive, so
 *     a drift has a loose edge and no iso-contour (the no-pop rule);
 * (7) the species MIX comes from the map, not from a fixed share;
 * (8) the grass plume (R2 CP2.7, docs/realism/R2_grass.md): parked in the shipped
 *     table, planted only by the meadowSlope layer, in drifts, on its own stalk. */
import { describe, expect, it } from 'vitest';
import { FLOWER_COMPOSITION_V1 as FC, type FlowerComposition } from '../../config/flowerComposition';
import { PLUME_V1 } from '../../config/grass/plume';
import { MEADOW_SLOPE_V1 } from '../../config/habitat/compositions/meadowSlope';
import { flowerCompositionWithLayers } from '../../config/habitat/flowerBridge';
import { band, driftAt, flowerQuery, flowerWeightsAt, pickFlowerSpecies } from './flowerField';
import { forbPlants } from './forbs';

/** A meadow cell: flat, moist, neutral curvature - the lab spot's numbers. */
const meadow = { h: 26.65, slopeDeg: 2, moisture: 0.7, curvature: -0.3, gx: 0.03, gz: 0.01 };

const on = (over: Partial<FlowerComposition> = {}): FlowerComposition => ({
  ...FC,
  ...over,
  enabled: true
});

/** A tilted plane: a fall of `deg` degrees toward -X, so the contours run along
 * Z and the slope direction is +X. The HEIGHT must follow the plane: the drift
 * noise reads height as its middle axis, and a constant height would make the
 * whole test a flat 2D field. */
function slope(deg: number) {
  const g = Math.tan((deg * Math.PI) / 180);
  return { slopeDeg: deg, gx: g, gz: 0 };
}

/** ...and the same plane with its height at one point. */
function plane(deg: number, x: number, z: number) {
  const s = slope(deg);
  return { ...meadow, ...s, h: 26.65 + x * s.gx + z * s.gz };
}

/** A 2 m grid over a square window centred on the origin. */
function grid(n: number, fn: (x: number, z: number) => number): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < n; i++) {
    const r: number[] = [];
    for (let j = 0; j < n; j++) r.push(fn((j - n / 2) * 2, (i - n / 2) * 2));
    rows.push(r);
  }
  return rows;
}

/** Length over width of a mask, the way a ribbon reads: the mean run of cells
 * above `thr` ALONG the contour (down the rows, which are Z) divided by the
 * mean run ACROSS it (along a row, which is X). Bands that touch diagonally
 * still measure as bands here, which a bounding box cannot see. On an
 * X-facing slope the contour runs along Z. */
function runRatio(cells: readonly (readonly number[])[], thr: number): number {
  const R = cells.length;
  const C = cells[0]!.length;
  const runs = (line: (k: number) => number, n: number): number => {
    let cur = 0;
    let sum = 0;
    let count = 0;
    for (let k = 0; k < n; k++) {
      if (line(k) > thr) cur++;
      else if (cur > 0) {
        sum += cur;
        count++;
        cur = 0;
      }
    }
    if (cur > 0) {
      sum += cur;
      count++;
    }
    return count > 0 ? sum / count : 0;
  };
  let along = 0;
  let alongN = 0;
  let across = 0;
  let acrossN = 0;
  for (let i = 0; i < R; i++) {
    const r = runs((k) => cells[i]![k]!, C);
    if (r > 0) {
      across += r;
      acrossN++;
    }
  }
  for (let j = 0; j < C; j++) {
    const r = runs((k) => cells[k]![j]!, R);
    if (r > 0) {
      along += r;
      alongN++;
    }
  }
  const a = alongN > 0 ? along / alongN : 0;
  const c = acrossN > 0 ? across / acrossN : 0;
  return c > 0 ? a / c : 0;
}

describe('composition switch', () => {
  it('answers nothing at all while disabled, and changes no draw', () => {
    /* the composition's own OFF switch means the old fixed-share clumps, byte
     * for byte - what a revert to the shipped placement looks like. */
    const off: FlowerComposition = { ...FC, enabled: false };
    const w = flowerWeightsAt(7, -1837, -4069, meadow, off);
    // five species since R2 CP2.7: 0 dandelion, 1 daisy, 2 yarrow, 3 poppy, 4 grassPlume
    expect(w).toEqual([0, 0, 0, 0, 0]);
    expect(pickFlowerSpecies(7, 12, 34, w, off)).toBe(-1);
    expect(forbPlants(7, 12, 34, 2, 0.9, undefined, { weights: w, cfg: off })).toEqual(
      forbPlants(7, 12, 34, 2, 0.9)
    );
  });
});

describe('weights', () => {
  it('are deterministic and in range over a real neighbourhood', () => {
    const cfg = on();
    for (let i = -30; i < 30; i++) {
      for (let j = -30; j < 30; j++) {
        const x = i * 2;
        const z = j * 2;
        const a = flowerWeightsAt(7, x, z, meadow, cfg);
        const b = flowerWeightsAt(7, x, z, meadow, cfg);
        expect(a).toEqual(b);
        for (const w of a) expect(w).toBeGreaterThanOrEqual(0);
        for (const w of a) expect(w).toBeLessThanOrEqual(1);
      }
    }
    // a different seed is a different meadow
    expect(flowerWeightsAt(8, -1837, -4069, meadow, cfg)).not.toEqual(
      flowerWeightsAt(7, -1837, -4069, meadow, cfg)
    );
  });

  it('never picks a parked species (yarrow) and never a species with weight 0', () => {
    const base = on();
    const cfg = { ...base, species: { ...base.species, yarrow: { ...base.species.yarrow, planted: false } } };
    let hits = 0;
    for (let i = -40; i < 40; i++) {
      for (let j = -40; j < 40; j++) {
        const w = flowerWeightsAt(7, i * 2, j * 2, meadow, cfg);
        expect(w[2]).toBe(0);
        const p = pickFlowerSpecies(7, i, j, w, cfg);
        expect(p).not.toBe(2);
        if (p >= 0) hits++;
      }
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('rejects the wrong terrain through the habitat bands', () => {
    const cfg = on();
    const steep = { ...meadow, ...slope(40) };
    expect(flowerWeightsAt(7, 100, 100, steep, cfg)).toEqual([0, 0, 0, 0, 0]);
    const dry = { ...meadow, moisture: 0.05 };
    expect(flowerWeightsAt(7, 100, 100, dry, cfg)[0]).toBe(0); // dandelion wants it moist
    const crest = { ...meadow, curvature: 0.9 };
    expect(flowerWeightsAt(7, 100, 100, crest, cfg)[0]).toBe(0); // and no crest
    // band(): a >= b drops the lower gate, c >= d the upper one; the plateau
    // between b and c is 1, and each ramp is a smoothstep.
    expect(band(-5, [0, 0, 1, 2])).toBe(1);
    expect(band(5, [0, 1, 2, 2])).toBe(1);
    expect(band(0.5, [0, 1, 2, 3])).toBeCloseTo(0.5, 5);
    expect(band(1.5, [0, 1, 2, 3])).toBe(1);
    expect(band(2.5, [0, 1, 2, 3])).toBeCloseTo(0.5, 5);
  });

  it('keeps the meadow on land: a tidal flat carries nothing, the same ground above the sea plane does', () => {
    /* the map tool found the DENSEST ground of the valley square at h -1.5 m -
     * a tidal flat, which the moisture + hollow gates love. Height is the one
     * thing that says land, so `minAboveSeaM` gates every species. */
    const cfg = on();
    const cellsWithWeight = (h: number) =>
      grid(24, (x, z) =>
        flowerWeightsAt(7, x, z, { ...meadow, h }, cfg).reduce((a, b) => a + b, 0)
      )
        .flat()
        .filter((v) => v > 0).length;
    expect(cellsWithWeight(cfg.minAboveSeaM - 0.4)).toBe(0);
    expect(cellsWithWeight(30)).toBeGreaterThan(0);
  });

  it('stretches along the contour: a 12-degree slope gives a 3x ribbon', () => {
    const cfg = on();
    const N = 140; // 2 m cells -> a 280 m square, several ribbons wide
    /* The daisy carries the long ribbon (driftLongM 60), so it is the species
     * the doc's 3x target is about. */
    const ribbons = grid(N, (x, z) => driftAt(flowerQuery(7, 'daisy', x, z, plane(12, x, z), cfg)));
    expect(runRatio(ribbons, 0.5)).toBeGreaterThanOrEqual(3);
    // the short-ribbon species is still clearly elongated, not round
    const dand = grid(N, (x, z) => driftAt(flowerQuery(7, 'dandelion', x, z, plane(12, x, z), cfg)));
    expect(runRatio(dand, 0.5)).toBeGreaterThanOrEqual(2);
    /* The same noise on FLAT ground: height no longer changes across the
     * window, so the band is a round blob, not a ribbon (the doc's "flat
     * ground gets round patches, which is also right"). */
    const blobs = grid(N, (x, z) => driftAt(flowerQuery(7, 'daisy', x, z, meadow, cfg)));
    expect(runRatio(blobs, 0.5)).toBeLessThan(3);
  });

  it('keeps a straggler outside every drift, so no border is a hard cut', () => {
    // driftCover past the noise range: no cell is inside a drift anywhere
    const cfg = on();
    const s = { ...cfg.species, dandelion: { ...cfg.species.dandelion, driftCover: 1.5 } };
    const noDrift: FlowerComposition = { ...cfg, species: s };
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 70; i++) {
      for (let j = 0; j < 70; j++) {
        const w = flowerWeightsAt(7, i * 3, j * 3, meadow, noDrift)[0]!;
        expect(w).toBeGreaterThanOrEqual(0);
        sum += w;
        n++;
      }
    }
    const mean = sum / n;
    // mean weight = habitat(1) x patch x stragglerRate, so it sits on the rate
    expect(mean).toBeGreaterThan(FC.species.dandelion.stragglerRate * 0.3);
    expect(mean).toBeLessThan(FC.species.dandelion.stragglerRate * 2.5);
  });
});

describe('the species mix comes from the map', () => {
  it('follows the weights, not a fixed share', () => {
    const cfg = on();
    // a habitat the dandelion cannot live in: every clump is a daisy
    const impossible: FlowerComposition = {
      ...cfg,
      species: {
        ...cfg.species,
        /* above the moisture domain: the up-ramp never starts */
        dandelion: { ...cfg.species.dandelion, moisture: [5, 6, 7, 8] },
        /* this test compares the DAISY against the dandelion's weights, so the
         * third species is parked (ba9a56d planted yarrow in the field). */
        yarrow: { ...cfg.species.yarrow, planted: false }
      }
    };
    /* a slope the daisy likes (mid slope) and a moisture band the dandelion
     * cannot live in: every clump must then be a daisy */
    const ground = { ...meadow, ...slope(10) };
    let daisy = 0;
    let clumps = 0;
    for (let i = -40; i < 40; i++) {
      for (let j = -40; j < 40; j++) {
        const w = flowerWeightsAt(7, i * 2, j * 2, ground, impossible);
        const p = pickFlowerSpecies(7, i, j, w, impossible);
        if (p === -1) continue;
        clumps++;
        if (p === 1) daisy++;
      }
    }
    expect(clumps).toBeGreaterThan(20);
    expect(daisy).toBe(clumps);
  });

  it('bakes a clump of the picked species, with its own plant count', () => {
    const cfg = on();
    const r = cfg.species.dandelion.clumpPlants;
    let checked = 0;
    for (let i = -25; i < 25 && checked < 12; i++) {
      for (let j = -25; j < 25 && checked < 12; j++) {
        const w = flowerWeightsAt(7, i * 2, j * 2, meadow, cfg);
        const p = pickFlowerSpecies(7, i, j, w, cfg);
        if (p !== 0) continue;
        const plants = forbPlants(7, i, j, 2, 0.9, undefined, { weights: w, cfg });
        expect(plants.length).toBeGreaterThanOrEqual(r[0]);
        expect(plants.length).toBeLessThanOrEqual(r[1]);
        for (const pl of plants) {
          expect(pl.species).toBe(0);
          /* one cell per plant (the no-blink rule): the centre is drawn in a
           * +-0.35 m square (cellM/2 - clumpRadiusM) and the Gaussian is
           * clamped to the 0.65 m clump radius, so a plant stays within 1.15 m
           * of its own cell centre - the same lip the old disc draw had. */
          expect(Math.hypot(pl.x, pl.z)).toBeLessThanOrEqual(1.15);
        }
        // deterministic
        expect(forbPlants(7, i, j, 2, 0.9, undefined, { weights: w, cfg })).toEqual(plants);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

/* ---- GRASS PLUME (R2 CP2.7, docs/realism/R2_grass.md): species 4 ----
 * The fifth forb is a grass seed head on a culm, placed by the meadowSlope
 * `seedPlume` LAYER (config/habitat/compositions/meadowSlopePlume.ts) while the
 * shipped table keeps its row parked - so the armed map here is the REAL one,
 * taken through the bridge, not a hand-written copy of the numbers. These tests
 * pin the world half of that: the parked row cannot leak into the shipped field
 * (the live golden), the bands reject the wrong ground, the drift is a drift and
 * not a wall, and a species-4 plant wears its own stalk table. */
const plumeOn = (): FlowerComposition => ({
  ...flowerCompositionWithLayers(FC, MEADOW_SLOPE_V1),
  enabled: true
});

describe('the grass plume (R2 CP2.7)', () => {
  it('is parked in the shipped table, so the shipped field draws no species 4', () => {
    const cfg = on();
    expect(cfg.species.grassPlume.planted).toBe(false);
    for (let i = -20; i < 20; i++) {
      for (let j = -20; j < 20; j++) {
        const w = flowerWeightsAt(7, i * 2, j * 2, meadow, cfg);
        expect(w[4]).toBe(0);
        expect(pickFlowerSpecies(7, i, j, w, cfg)).not.toBe(4);
      }
    }
  });

  it('is the only answer when it is the only species planted', () => {
    const base = plumeOn();
    const cfg: FlowerComposition = {
      ...base,
      species: {
        ...base.species,
        dandelion: { ...base.species.dandelion, planted: false },
        daisy: { ...base.species.daisy, planted: false }
      }
    };
    let clumps = 0;
    for (let i = -40; i < 40; i++) {
      for (let j = -40; j < 40; j++) {
        const w = flowerWeightsAt(7, i * 2, j * 2, meadow, cfg);
        const p = pickFlowerSpecies(7, i, j, w, cfg);
        if (p === -1) continue;
        clumps++;
        expect(p).toBe(4);
      }
    }
    expect(clumps).toBeGreaterThan(20);
  });

  it('rejects steep ground and dry ground through its own bands', () => {
    const cfg = plumeOn();
    // the layer's bands are moisture 0.2-0.35-0.8-0.9 and slope 0-3-28-34 deg
    expect(flowerWeightsAt(7, 100, 100, { ...meadow, ...slope(40) }, cfg)[4]).toBe(0);
    expect(flowerWeightsAt(7, 100, 100, { ...meadow, moisture: 0.1 }, cfg)[4]).toBe(0);
    expect(flowerWeightsAt(7, 100, 100, meadow, cfg)[4]).toBeGreaterThan(0);
  });

  it('grows in drifts: a share of the ground, and a loose edge, not a wall', () => {
    const cfg = plumeOn();
    let cells = 0;
    let cover = 0;
    let deep = 0;
    let wDeep = 0;
    let far = 0;
    let wFar = 0;
    for (let i = -60; i < 60; i++) {
      for (let j = -60; j < 60; j++) {
        const x = i * 2;
        const z = j * 2;
        // the drift noise reads HEIGHT as its middle axis, so the ground tilts
        const cell = plane(12, x, z);
        const d = driftAt(flowerQuery(7, 'grassPlume', x, z, cell, cfg));
        const w = flowerWeightsAt(7, x, z, cell, cfg)[4];
        cells++;
        // the SAME definition tools/flower_map.mjs prints as "cover"
        if (w > 0.05) cover++;
        if (d > 0.9) {
          deep++;
          wDeep += w;
        } else if (d < 0.05) {
          far++;
          wFar += w;
        }
      }
    }
    const share = cover / cells;
    // the poppy lesson (TRACKER 11-08): driftCover/patchCover are THRESHOLDS,
    // so a wrong reading plants the whole plot. A wall fails this. On the real
    // DEM at c1 the same numbers measure cover 27.9 % (tools/flower_map --lab).
    expect(share).toBeGreaterThan(0.05);
    expect(share).toBeLessThan(0.5);
    // inside the ribbon vs outside it: the straggler term keeps the weight above
    // 0 (a loose edge, never an iso-contour - the no-pop rule) but it is small.
    expect(wDeep / deep).toBeGreaterThan(10 * (wFar / far));
  });

  it('bakes a species-4 clump on the plume stalk, deterministically', () => {
    const cfg = plumeOn();
    let checked = 0;
    for (let i = -30; i < 30 && checked < 8; i++) {
      for (let j = -30; j < 30 && checked < 8; j++) {
        const w = flowerWeightsAt(7, i * 2, j * 2, meadow, cfg);
        if (w[4] <= 0) continue;
        const comp = { weights: [0, 0, 0, 0, w[4]] as const, cfg };
        const plants = forbPlants(7, i, j, 2, 0.9, undefined, comp);
        if (plants.length === 0) continue;
        const r = cfg.species.grassPlume.clumpPlants;
        expect(plants.length).toBeGreaterThanOrEqual(r[0]);
        expect(plants.length).toBeLessThanOrEqual(r[1]);
        for (const p of plants) {
          expect(p.species).toBe(4);
          // grass.plume.stalkM, not the yarrow's stem (config/forbs.ts row)
          expect(p.stemH).toBeGreaterThanOrEqual(PLUME_V1.stalkM[0]);
          expect(p.stemH).toBeLessThanOrEqual(PLUME_V1.stalkM[1]);
        }
        expect(forbPlants(7, i, j, 2, 0.9, undefined, comp)).toEqual(plants);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
