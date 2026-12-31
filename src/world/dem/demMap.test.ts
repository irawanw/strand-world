/* demMap.test.ts - the DEM acceptance for the elevation window (world/dem/demMap.ts).
 *
 * What it proves, against the SHIPPED grid (assets/dem/isafjordur.bin, the file
 * the app fetches):
 *  1. the header parses and the window is a fjord, not a puddle (landFraction);
 *  2. CUT_FULL passes through the data at a texel centre (Catmull-Rom is a
 *     interpolating filter, so an exact match proves the world->texel mapping,
 *     the row-major/NW order and the cell size are all right at once);
 *  3. the cuts really low-pass: roughness falls monotonically full -> mid -> low,
 *     and no cut leaves the range of its own 3x3 neighbourhood (no overshoot);
 *  4. the coastline is the same in every cut, water is depth > 0, land is 0, and
 *     the depth profile matches a brute-force distance-to-coast to within a few
 *     percent (that cross-checks the chamfer transform, which is an approximation);
 *  5. outside the window the sampler clamps to the edge and `weight` falls off
 *     monotonically, which is what keeps the border crack-free without a wall;
 *  6. decode cost, and that a corrupt header is refused instead of sampled;
 *  7. the stored quantum: the survey is sub-metre, so a grid whose land heights
 *     are whole metres is the v1 staircase back (straight 1 m risers, and the splat
 *     mask paints a line along each of them).
 *
 * How to change safely: these are behavioural bounds, not golden numbers - if a
 * new window changes landFraction, fix the bound to what the review picked it
 * for, do not paste the new measurement in blind. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rand } from '../../core/rng';
import { DEM_V1 } from '../../config/dem';
import { smoothstep } from '../../core/math';
import { CUT_FULL, CUT_LOW, CUT_MID, type HeightCut } from '../height/cuts';
import {
  DEM_HEADER_BYTES,
  DEM_UNITS_PER_M,
  DEM_VERSION,
  decodeDem,
  decodeDemHeader,
  type DemMap,
} from './demMap';

const FILE = new URL('../../../assets/dem/isafjordur.bin', import.meta.url);
/** A detached copy, so byteOffset is 0 (a Node Buffer shares a pool). */
const bytes: ArrayBuffer = readFileSync(FILE).slice(0).buffer as ArrayBuffer;
const dem: DemMap = decodeDem(bytes);
const n = dem.n;
/** Level-0 metres, read by a path independent of the sampler (its authority): the
 * v2 payload is Int16 DECIMETRES, so this divides by the advertised unit. */
const view = new DataView(bytes);
const grid = new Float32Array(n * n);
for (let i = 0; i < n * n; i++)
  grid[i] = view.getInt16(DEM_HEADER_BYTES + i * 2, true) / DEM_UNITS_PER_M;
const cell = dem.cellM;
const half = dem.halfM;
/** World position of texel (i, j) centre - the mapping the sampler must use. */
const texelX = (i: number) => -half + (i + 0.5) * cell;

/** Mean |2h(x) - h(x-s) - h(x+s)| with s = 2 cells (31 m): a discrete Laplacian,
 * which cancels slopes and measures the energy of wavelengths below s - exactly
 * what a cut is supposed to remove. Land points only: the rebuilt sea shelf is
 * identical in every channel and would swamp the difference. */
function roughness(cut: HeightCut): number {
  const s = 2 * cell;
  let sum = 0;
  let hits = 0;
  for (let t = 0; t < 6000; t++) {
    const x = (rand(11, t) * 2 - 1) * 7400;
    const z = (rand(12, t) * 2 - 1) * 7400;
    const a = dem.sampleM(x - s, z, CUT_FULL);
    const b = dem.sampleM(x + s, z, CUT_FULL);
    if (a <= 0 || b <= 0 || dem.sampleM(x, z, CUT_FULL) <= 0) continue;
    sum += Math.abs(2 * dem.sampleM(x, z, cut) - a - b);
    hits++;
  }
  expect(hits, 'the sample has to land on dry ground').toBeGreaterThan(1000);
  return sum / hits;
}

/** Brute-force distance (metres) from texel (i,j) to the nearest dry texel -
 * an independent algorithm, so it validates the chamfer pass. */
function trueCoastDistM(i: number, j: number, limitTexels = 600): number {
  let best = Infinity;
  for (let jj = 0; jj < n; jj++) {
    const dj = Math.abs(jj - j);
    if (dj * cell > Math.min(best, limitTexels * cell)) continue;
    for (let ii = 0; ii < n; ii++) {
      const di = Math.abs(ii - i);
      const d = Math.hypot(di, dj);
      if (d * cell > Math.min(best, limitTexels * cell)) continue;
      if (grid[jj * n + ii]! > dem.header.seaLevelM) best = Math.min(best, d * cell);
    }
  }
  return best;
}

describe('SDEM header', () => {
  it('parses the shipped window and refuses anything else', () => {
    const h = decodeDemHeader(bytes);
    expect(h.version).toBe(DEM_VERSION);
    expect(h.n).toBe(1024);
    expect(h.spanM).toBe(16000);
    expect(h.cellM).toBeCloseTo(15.625, 4);
    expect(h.seaLevelM).toBe(0); // the bake stamps the survey's own 0 m
    // The review picked Isafjordurdjup for basalt plateaus + sea + a lake: a
    // window that is nearly all land or nearly all sea is the wrong window.
    expect(dem.landFraction).toBeGreaterThan(0.45);
    expect(dem.landFraction).toBeLessThan(0.9);

    const bad = bytes.slice(0);
    new DataView(bad).setUint8(1, 0);
    expect(() => decodeDem(bad)).toThrow(/SDEM/);
    const oldV = bytes.slice(0);
    new DataView(oldV).setUint16(4, 9, true);
    expect(() => decodeDem(oldV)).toThrow(/version/);
    // A v1 file (whole metres, unit field 1000 mm) must be refused, not sampled as
    // garbage: sampling it would put every height 10x too high.
    const v1unit = bytes.slice(0);
    new DataView(v1unit).setUint32(56, 1000, true);
    expect(() => decodeDem(v1unit)).toThrow(/unit/);
    expect(() => decodeDem(bytes.slice(0, 4096))).toThrow(/truncated|short/);
  });

  it('decodes in the loader budget', () => {
    const t0 = performance.now();
    decodeDem(bytes);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});

describe('CUT_FULL is the data', () => {
  it('passes through at texel centres, on land', () => {
    let checked = 0;
    for (let s = 0; s < 400 && checked < 40; s++) {
      const i = 2 + Math.floor(rand(21, s) * (n - 4));
      const j = 2 + Math.floor(rand(22, s) * (n - 4));
      const v = grid[j * n + i]!;
      if (v <= dem.header.seaLevelM) continue; // water is rebuilt depth, not data
      // inside the shore band the surface is the tent, not the stored texel, which
      // is the whole point (the one-texel coastal staircase is what draws as plates). So
      // "the sampler passes the data through" is a statement about ground that is not
      // within shoreTopM of the waterline.
      if (Math.abs(v - dem.header.seaLevelM) < DEM_V1.shoreTopM) continue;
      expect(dem.sampleM(texelX(i), texelX(j), CUT_FULL)).toBeCloseTo(v, 3);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(40);
  });

  it('is a pure function of position: two decodes agree', () => {
    const other = decodeDem(bytes.slice(0));
    for (let s = 0; s < 300; s++) {
      const x = (rand(31, s) * 2 - 1) * 12000;
      const z = (rand(32, s) * 2 - 1) * 12000;
      expect(dem.sampleM(x, z, CUT_MID)).toBe(other.sampleM(x, z, CUT_MID));
    }
  });
});

describe('stored precision', () => {
  it('keeps sub-metre land heights, so a gentle slope is not a 1 m staircase', () => {
    // Measured both ways on this window: the decimetre store gives 0.888 of land
    // texels a sub-metre part and 0.049 of land-to-land steps of EXACTLY 1 m; the
    // same grid rounded to whole metres (what v1 shipped) gives 0.000 and 0.200 -
    // that is a straight riser on every flank, the contour lines in the shots.
    // Both bounds sit far from the two ends, so the staircase cannot sneak back.
    let dry = 0;
    let subMetre = 0;
    let pairs = 0;
    let exactOne = 0;
    for (let j = 0; j < n; j += 2) {
      for (let i = 0; i < n - 1; i += 2) {
        const a = grid[j * n + i]!;
        const b = grid[j * n + i + 1]!;
        if (a <= dem.header.seaLevelM || b <= dem.header.seaLevelM) continue;
        dry++;
        pairs++;
        if (Math.abs(a - Math.round(a)) > 1e-4) subMetre++;
        if (Math.abs(Math.abs(b - a) - 1) < 2e-3) exactOne++;
      }
    }
    expect(dry).toBeGreaterThan(100000);
    expect(subMetre / dry).toBeGreaterThan(0.75);
    expect(exactOne / pairs).toBeLessThan(0.12);
  });
});

describe('the R2 cut filter', () => {
  it('removes roughness monotonically full -> mid -> low', () => {
    const full = roughness(CUT_FULL);
    const mid = roughness(CUT_MID);
    const low = roughness(CUT_LOW);
    // Since 12-30 (cutLevels [0,0,1]) mid samples the full survey: it is drawn at 2-5 m
    // vertex steps, far finer than the 15.6 m cell, so it has nothing to low-pass. Low
    // must really be smoother (it reaches 31 m steps), and none may be flattened to a
    // plane (the low cut still carries the fjord walls).
    expect(mid).toBeLessThanOrEqual(full);
    expect(low).toBeLessThan(mid * 0.95);
    expect(low).toBeGreaterThan(full * 0.3);
  });

  it('never leaves the range of its own neighbourhood, in any cut', () => {
    const w = 8; // a level-2 bicubic reaches +-2 texels of ITS grid = +-8 here
    for (let s = 0; s < 600; s++) {
      const i = w + 1 + Math.floor(rand(41, s) * (n - 2 * (w + 1)));
      const j = w + 1 + Math.floor(rand(42, s) * (n - 2 * (w + 1)));
      const x = texelX(i);
      const z = texelX(j);
      if (grid[j * n + i]! <= dem.header.seaLevelM) continue;
      let mn = Infinity;
      let mx = -Infinity;
      for (let dj = -w; dj <= w; dj++) {
        for (let di = -w; di <= w; di++) {
          const v = grid[(j + dj) * n + (i + di)]!;
          mn = Math.min(mn, v);
          mx = Math.max(mx, v);
        }
      }
      for (const cut of [CUT_FULL, CUT_MID, CUT_LOW] as const) {
        const h = dem.sampleM(x, z, cut);
        const pad = 0.15 * (mx - mn) + 1; // Catmull-Rom may overshoot its own taps
        expect(h).toBeGreaterThanOrEqual(mn - pad);
        expect(h).toBeLessThanOrEqual(mx + pad);
      }
    }
  });
});

describe('the sea', () => {
  it('keeps one coastline in every cut, with depth only on water', () => {
    let wet = 0;
    let dry = 0;
    for (let s = 0; s < 2000 && (wet < 25 || dry < 25); s++) {
      const i = 2 + Math.floor(rand(51, s) * (n - 4));
      const j = 2 + Math.floor(rand(52, s) * (n - 4));
      const x = texelX(i);
      const z = texelX(j);
      const isWet = grid[j * n + i]! <= dem.header.seaLevelM;
      const depth = dem.depthM(x, z);
      const h = dem.sampleM(x, z, CUT_FULL);
      if (isWet) {
        // The bake clamps every below-sea texel to exactly 0 m, so wet is `h <= sea`.
        // OUTSIDE the R1e shore band the floor is exactly the rebuilt shelf; inside it
        // the floor is the shelf or the shore dip, whichever is deeper, so the shelf is
        // a floor and not the answer (the bound allows for the bicubic undershooting a
        // large coastal riser by a tenth of it).
        expect(h).toBeLessThan(dem.header.seaLevelM);
        expect(depth).toBeGreaterThan(0);
        const band = 1 - smoothstep(DEM_V1.shoreFootM, DEM_V1.shoreTopM, Math.abs(grid[j * n + i]! - dem.header.seaLevelM));
        if (band <= 0) expect(h).toBeCloseTo(dem.header.seaLevelM - depth, 6);
        else {
          expect(h).toBeLessThanOrEqual(dem.header.seaLevelM - depth + 1e-6);
          expect(h).toBeGreaterThan(
            dem.header.seaLevelM - Math.max(depth, DEM_V1.shoreOceanFloorM) - 3
          );
        }
        wet++;
      } else {
        expect(depth).toBe(0);
        dry++;
      }
      // The waterline is decided by level 0 in EVERY cut: a wet point gets the
      // identical floor from all three channels (a waterline that moved between
      // channels would be an R1 break); a dry point's CUT_FULL is the data.
      if (isWet) {
        for (const cut of [CUT_MID, CUT_LOW] as const)
          expect(dem.sampleM(x, z, cut)).toBe(h);
      } else {
        expect(dem.sampleM(x, z, CUT_FULL)).toBeGreaterThanOrEqual(dem.header.seaLevelM);
      }
    }
    expect(wet).toBeGreaterThanOrEqual(25);
    expect(dry).toBeGreaterThanOrEqual(25);
  });

  it('depths the floor by distance to the coast, matching a brute-force search', () => {
    // Deepest texel of the biggest water body: find a wet texel whose 64-texel
    // neighbourhood is entirely wet, then compare the shelf to the true distance.
    let best: readonly [number, number] | null = null;
    outer: for (let j = 70; j < n - 70; j += 7) {
      for (let i = 70; i < n - 70; i += 7) {
        let allWet = true;
        for (let dj = -64; dj <= 64 && allWet; dj += 8) {
          for (let di = -64; di <= 64; di += 8) {
            if (grid[(j + dj) * n + (i + di)]! > dem.header.seaLevelM) allWet = false;
          }
        }
        if (allWet) {
          best = [i, j];
          break outer;
        }
      }
    }
    expect(best).not.toBeNull();
    const [bi, bj] = best!;
    const x = texelX(bi);
    const z = texelX(bj);
    const dTrue = trueCoastDistM(bi, bj);
    const expectDepth = DEM_V1.seaFloorDepthM * (1 - Math.exp(-dTrue / DEM_V1.seaRampM));
    const got = dem.depthM(x, z);
    // The 3x3 chamfer overestimates the distance slightly, so the shelf it
    // produces is a little deeper than the true one; 6 % is the accepted bound.
    expect(got).toBeGreaterThan(expectDepth * 0.94);
    expect(got).toBeLessThanOrEqual(DEM_V1.seaFloorDepthM + 0.01);
    // And monotone: a texel 3 cells closer to land is not deeper.
    let closer = -1;
    for (let di = 1; di < 64; di++) {
      if (grid[bj * n + (bi - di)]! > dem.header.seaLevelM) {
        closer = bi - di - 1;
        break;
      }
    }
    if (closer > 0) expect(dem.depthM(texelX(closer), z)).toBeLessThan(got);
  });
});

describe('the R1e shore ramp', () => {
  const sea = dem.header.seaLevelM;
  /** The field exactly as R1d shipped it: the shore band switched off. */
  const raw = decodeDem(bytes, { ...DEM_V1, shoreTopM: 0 });

  /** A minimal SDEM writer: the shipped fjord cannot isolate the shore rules (its
   * chamfer shelf is deeper than the shore dip, and its gentle shelf really is flat),
   * so the staircase and the dip are proved on a coast this test draws itself. */
  function encodeDem(
    side: number,
    spanM: number,
    seaLevelM: number,
    cellM: number,
    h: (i: number, j: number) => number
  ): ArrayBuffer {
    const buf = new ArrayBuffer(64 + side * side * 2);
    const v = new DataView(buf);
    'SDEM'.split('').forEach((c, k) => v.setUint8(k, c.charCodeAt(0)));
    v.setUint16(4, DEM_VERSION, true);
    v.setUint16(6, 64, true);
    v.setUint32(8, side, true);
    v.setUint32(12, spanM, true);
    v.setInt32(24, seaLevelM, true);
    v.setFloat32(44, cellM, true);
    v.setUint32(56, 1000 / DEM_UNITS_PER_M, true);
    for (let j = 0; j < side; j++)
      for (let i = 0; i < side; i++)
        v.setInt16(64 + (j * side + i) * 2, Math.round(h(i, j) * DEM_UNITS_PER_M), true);
    return buf;
  }

  /** A 1 km window, 16 m texels: sea written as EXACTLY 0 (what the sources do) up to
   * j = 32, then FLAT 64 m terraces that step up 2 m at a time - what a quantised
   * coastline actually decodes to: dead-flat facets separated by risers. seaRampM is so
   * wide that the chamfer shelf is ~empty and the shore rules are all that is left. */
  const stair = (i: number, j: number): number => (j < 32 ? 0 : 2 * Math.floor((j - 28) / 4));
  const flatTuning = { ...DEM_V1, levels: 1, cutLevels: [0, 0, 0], seaRampM: 1e7 };
  const stepped = decodeDem(encodeDem(64, 1024, 0, 16, stair), flatTuning);
  const bare = decodeDem(encodeDem(64, 1024, 0, 16, stair), {
    ...flatTuning,
    shoreTopM: 0
  });

  it('never puts dry ground on water the data calls sea', () => {
    // The artifact is not roughness: it is DRY
    // ground inside the sea, drawn as a white plate under the sea's transparent sheet.
    // It happens because the full field is a Catmull-Rom, which overshoots a step - on
    // the shipped window a texel stored at exactly sea level read +0.17 m - so a point
    // whose stored neighbourhood is pure water can come out above the waterline. The
    // shore field is a bilinear of the floored grid, so it can only read what its own
    // texels say. The spit below is the shape that triggers it: water on three sides.
    const sea = dem.header.seaLevelM;
    const spit = (i: number, j: number): number => {
      if (j >= 29 && j <= 31 && i >= 8 && i <= 10) return 2;
      return stair(i, j);
    };
    const bytesSpit = encodeDem(64, 1024, 0, 16, spit);
    const raw = decodeDem(bytesSpit, { ...flatTuning, shoreTopM: 0 });
    const tent = decodeDem(bytesSpit, flatTuning);
    const half = 512;
    let allSea = 0;
    let rawDry = 0;
    let tentDry = 0;
    for (let z = -120; z <= 120; z += 1.3) {
      for (let x = -400; x <= 400; x += 2.1) {
        const u = (x + half) / 16 - 0.5;
        const v = (z + half) / 16 - 0.5;
        const i = Math.floor(u);
        const j = Math.floor(v);
        // The exact 2x2 window the shore field interpolates.
        let anyLand = false;
        for (let dj = 0; dj <= 1 && !anyLand; dj++)
          for (let di = 0; di <= 1; di++) if (spit(i + di, j + dj) > sea) anyLand = true;
        if (anyLand) continue;
        allSea++;
        if (raw.sampleM(x, z) > sea) rawDry++;
        if (tent.sampleM(x, z) > sea) tentDry++;
      }
    }
    expect(allSea).toBeGreaterThan(2000);
    expect(rawDry, 'the overshoot has to be reachable in the raw field').toBeGreaterThan(0);
    expect(tentDry, 'the shore field must keep pure water under the sea').toBe(0);
  });

  it('gives the shallows a floor where the shelf has none', () => {
    // With seaRampM at 1e7 the chamfer shelf is ~0 m, so the dip (review: ocean
    // texels inside the band become sea - shoreOceanFloorM) is the only thing between
    // the waterline and a seabed at exactly 0. It is a FLOOR, not a cap: on the normal
    // ramp the shelf 400 m out is far deeper and stays the answer.
    expect(bare.depthM(0, -100)).toBeLessThan(0.05);
    expect(bare.sampleM(0, -100)).toBeGreaterThan(-0.05);
    expect(stepped.sampleM(0, -100)).toBeLessThanOrEqual(-DEM_V1.shoreOceanFloorM + 0.01);
    const shelf = decodeDem(encodeDem(64, 1024, 0, 16, stair), {
      ...DEM_V1,
      levels: 1,
      cutLevels: [0, 0, 0]
    });
    expect(shelf.sampleM(0, -400)).toBeLessThan(-DEM_V1.shoreOceanFloorM - 1);
  });

  it('never lifts the coastal seabed, and moves the waterline only a little', () => {
    // On the shipped window the dip is mostly redundant: the chamfer shelf is already
    // 0.8-2.2 m deep at the first ocean texels (measured over 2 619 of them), so what
    // the band visibly does there is move the waterline to where the smoothed surface
    // crosses sea level. 3.8 % of the coastal band flipped dry; a tenth moving inland
    // would be the coastline changing under the player's feet.
    let coastal = 0;
    let wet = 0;
    let raised = 0;
    let flipped = 0;
    for (let j = 3; j < n - 3; j += 2) {
      for (let i = 3; i < n - 3; i += 2) {
        if (grid[j * n + i]! > sea) continue;
        let touches = false;
        for (let dj = -2; dj <= 2 && !touches; dj++)
          for (let di = -2; di <= 2; di++)
            if (grid[(j + dj) * n + (i + di)]! > sea) {
              touches = true;
              break;
            }
        if (!touches) continue;
        coastal++;
        const x = texelX(i);
        const z = texelX(j);
        const h0 = raw.sampleM(x, z);
        const h1 = dem.sampleM(x, z);
        if (h1 > sea) flipped++;
        else {
          wet++;
          if (h1 > h0 + 1e-9) raised++;
        }
      }
    }
    expect(coastal).toBeGreaterThan(1000);
    expect(wet).toBeGreaterThan(1000);
    expect(raised, 'a wet texel may only get deeper').toBe(0);
    expect(flipped / coastal, 'the coastline must not move inland wholesale').toBeLessThan(0.1);
  });

  it('leaves every point away from the waterline bit-identical', () => {
    let checked = 0;
    for (let s = 0; s < 4000; s++) {
      const x = (rand(81, s) * 2 - 1) * (half - cell);
      const z = (rand(82, s) * 2 - 1) * (half - cell);
      const h0 = raw.sampleM(x, z);
      if (Math.abs(h0 - sea) < DEM_V1.shoreTopM + 1) continue;
      expect(dem.sampleM(x, z)).toBe(h0);
      checked++;
    }
    expect(checked).toBeGreaterThan(3000);
  });

  it('answers one floor in all three cuts inside the band', () => {
    // At a texel centre the bicubic IS the stored value, and |h - sea| <= shoreFootM
    // means band = 1: the answer then may not depend on the cut at all. That is the R1
    // invariant the shore has to keep while the cuts still differ inland.
    let checked = 0;
    for (let s = 0; s < 6000 && checked < 60; s++) {
      const i = 2 + Math.floor(rand(91, s) * (n - 4));
      const j = 2 + Math.floor(rand(92, s) * (n - 4));
      if (Math.abs(grid[j * n + i]! - sea) > DEM_V1.shoreFootM) continue;
      const x = texelX(i);
      const z = texelX(j);
      const h = dem.sampleM(x, z, CUT_FULL);
      expect(dem.sampleM(x, z, CUT_MID)).toBe(h);
      expect(dem.sampleM(x, z, CUT_LOW)).toBe(h);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('outside the window', () => {
  it('clamps the height to the edge and fades the weight monotonically', () => {
    // Clamp-to-edge: a point outside gets the last texel column of its OWN row,
    // so the field stays pure and finite where the CDLOD asks for it.
    const edge = dem.sampleM(half - cell / 2, 0, CUT_FULL);
    expect(dem.sampleM(half + 400, 0, CUT_FULL)).toBeCloseTo(edge, 3);
    expect(dem.sampleM(half + 40000, 7000, CUT_FULL)).toBeCloseTo(
      dem.sampleM(half - cell / 2, 7000, CUT_FULL),
      3,
    );
    expect(dem.outsideM(0, 0)).toBe(0);
    expect(dem.outsideM(half - 1, 0)).toBe(0);
    expect(dem.outsideM(half + 500, 0)).toBeCloseTo(500, 3);
    let prev = 1.01;
    for (let d = -half; d <= DEM_V1.outerBlendM * 1.5; d += 300) {
      const w = dem.weight(half + d, 0);
      expect(w).toBeLessThanOrEqual(prev + 1e-9);
      expect(w).toBeGreaterThanOrEqual(0);
      prev = w;
    }
    expect(dem.weight(half, 0)).toBe(1);
    expect(dem.weight(half + DEM_V1.outerBlendM, 0)).toBe(0);
    // Still a pure, finite field far away (the CDLOD asks out to its far ring).
    expect(Number.isFinite(dem.sampleM(30000, -30000, CUT_LOW))).toBe(true);
  });
});
