/* height.test.ts - P1.2 acceptance: adjacent sample grids share edges
 * bit-for-bit (seam test), height range stays within the band derived
 * from config/terrain so retuning does not silently invalidate the test,
 * and the field is deterministic per seed. */
import { describe, expect, it } from 'vitest';
import { HeightV1 } from './height';
import { HEIGHT_V1 } from '../../config/terrain';
import { readFileSync } from 'node:fs';
import { rand } from '../../core/rng';
import { smoothstep } from '../../core/math';
import { DEM_V1 } from '../../config/dem';
import { DEM_HEADER_BYTES, DEM_UNITS_PER_M, decodeDem } from '../dem/demMap';
import { createHeightField } from './createField';
import { CUT_FULL, CUT_LOW, CUT_MID } from './cuts';

const N = 65;
const STEP = 4;

function grid(h: HeightV1, x0: number, z0: number): Float32Array {
  const out = new Float32Array(N * N);
  h.sampleGrid(x0, z0, STEP, N, out);
  return out;
}

describe('HeightV1', () => {
  it('shares grid edges bit-for-bit with all four neighbours', () => {
    const h = new HeightV1(7);
    const a = grid(h, 0, 0);
    // Neighbour origins use the same arithmetic a caller would: x0 + (n-1)*step.
    const east = grid(h, (N - 1) * STEP, 0);
    const north = grid(h, 0, (N - 1) * STEP);
    const diag = grid(h, (N - 1) * STEP, (N - 1) * STEP);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (i === N - 1) {
          expect(east[j * N]!).toBe(a[j * N + (N - 1)!]);
          expect(diag[j * N]!).toBe(north[j * N + (N - 1)!]);
        }
        if (j === N - 1) {
          expect(north[i]!).toBe(a[(N - 1) * N + i]!);
          expect(diag[i]!).toBe(east[(N - 1) * N + i]!);
        }
      }
    }
  });

  it('stays within the configured band with real spread on several seeds', () => {
    for (const seed of [7, 42, 1234, 99991]) {
      const h = new HeightV1(seed);
      let min = Infinity;
      let max = -Infinity;
      for (let x = -8000; x <= 8000; x += 128) {
        for (let z = -8000; z <= 8000; z += 128) {
          const v = h.heightAt(x, z);
          expect(Number.isFinite(v)).toBe(true);
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      expect(min).toBeGreaterThanOrEqual(HEIGHT_V1.seaFloorM - 0.001);
      const top = HEIGHT_V1.plainsMaxM + HEIGHT_V1.mountainMaxM + HEIGHT_V1.detailAmpM;
      expect(max).toBeLessThanOrEqual(top + 1);
      expect(min).toBeLessThan(HEIGHT_V1.seaFloorM * 0.6);
      expect(max).toBeGreaterThan(0.7 * (HEIGHT_V1.plainsMaxM + HEIGHT_V1.mountainMaxM));
    }
  });

  it('is deterministic per seed and differs across seeds', () => {
    const a = new HeightV1(7);
    const b = new HeightV1(7);
    const c = new HeightV1(8);
    const ga = grid(a, -500, 250);
    const gb = grid(b, -500, 250);
    const gc = grid(c, -500, 250);
    let same = 0;
    for (let i = 0; i < ga.length; i++) {
      expect(ga[i]).toBe(gb[i]);
      if (ga[i] === gc[i]) same++;
    }
    expect(same).toBeLessThan(ga.length / 10);
  });
});

/* the DEM (TERRAIN_GUIDE 7): the same field over the real Ísafjörður window.
 * These are the cases the procedural tests cannot cover - that the surveyed
 * ground actually wins inside the window, that the border mix is a pure function
 * of position (so two tiles of different LOD agree bit-for-bit over real data),
 * and that the detail/terrace terms behave on data instead of on noise.
 * The window is the shipped asset, so this test is the guard on the bake tool too. */
describe('HeightV1 over the real elevation window', () => {
  // A detached copy: a Node Buffer shares a pool, so its byteOffset is not 0.
  const bytes: ArrayBuffer = readFileSync(
    new URL('../../../assets/dem/isafjordur.bin', import.meta.url),
  ).slice(0).buffer as ArrayBuffer;
  const dem = decodeDem(bytes);
  /** Level-0 metres, read by a path independent of the sampler (its authority):
   * the v2 payload is Int16 DECIMETRES, so this divides by the advertised unit. */
  const view = new DataView(bytes);
  const data = new Float32Array(dem.n * dem.n);
  for (let i = 0; i < data.length; i++)
    data[i] = view.getInt16(DEM_HEADER_BYTES + i * 2, true) / DEM_UNITS_PER_M;
  const proc = createHeightField(7);
  const real = createHeightField(7, dem);
  const cell = dem.cellM;
  const half = dem.halfM;
  /** Texel-centre world position, safely away from the window border. */
  const tx = (i: number) => -half + (i + 0.5) * cell;

  it('drives the landform inside the window, in every cut', () => {
    let dry = 0;
    let cutSpread = 0;
    for (let s = 0; s < 500 && dry < 60; s++) {
      const i = 8 + Math.floor(rand(61, s) * (dem.n - 16));
      const j = 8 + Math.floor(rand(62, s) * (dem.n - 16));
      const x = tx(i);
      const z = tx(j);
      // Strata is a procedural-landform modifier: inside the window the macro IS
      // the survey, so an exact match here is also the "no terraces on real
      // cliffs" gate.
      // the survey minus the hillside gully carve (DemMap.gullyAt, the same in
      // every cut, so the cut morph never sees it)
      const carve = (h: number): number => h - DEM_V1.drainage.carveM * smoothstep(0.05, 0.8, dem.gullyAt(x, z));
      expect(real.macroAt(x, z, CUT_FULL)).toBeCloseTo(carve(dem.sampleM(x, z, CUT_FULL)), 6);
      expect(real.macroAt(x, z, CUT_LOW)).toBeCloseTo(carve(dem.sampleM(x, z, CUT_LOW)), 6);
      // The cuts must differ, or the window is not being low-passed per channel.
      cutSpread += Math.abs(dem.sampleM(x, z, CUT_FULL) - dem.sampleM(x, z, CUT_LOW));
      if (data[j * dem.n + i]! > 0) dry++;
    }
    expect(dry).toBeGreaterThanOrEqual(60);
    // 0.21 m measured with low on level 1 (31 m) instead of level 2 (62 m)
    expect(cutSpread / dry).toBeGreaterThan(0.1);
  });

  it('leaves the procedural field alone outside the blend band', () => {
    for (const [x, z] of [
      [11000, 0],
      [0, -11000],
      [-12000, 9000],
      [12000, -12000],
    ] as const) {
      expect(dem.weight(x, z)).toBe(0);
      expect(real.heightAt(x, z, CUT_FULL)).toBe(proc.heightAt(x, z, CUT_FULL));
      expect(real.macroAt(x, z, CUT_MID)).toBe(proc.macroAt(x, z, CUT_MID));
    }
  });

  it('mixes across the border by weight, as one pure function of position', () => {
    let inside = 0;
    let blended = 0;
    for (let s = 0; s < 400; s++) {
      const d = (rand(71, s) - 0.35) * DEM_V1.outerBlendM * 1.6;
      const z = tx(Math.floor(rand(72, s) * dem.n));
      const x = half + d;
      const w = dem.weight(x, z);
      const p = proc.macroAt(x, z, CUT_FULL);
      const expect0 = w <= 0 ? p : p + w * (dem.sampleM(x, z, CUT_FULL) - p);
      expect(real.macroAt(x, z, CUT_FULL)).toBeCloseTo(expect0, 5);
      if (w >= 1) inside++;
      if (w > 0 && w < 1) blended++;
    }
    // Both ends of the band must actually be sampled, or the test proves nothing.
    expect(inside).toBeGreaterThan(10);
    expect(blended).toBeGreaterThan(10);
  });

  it('keeps the real sea floor smooth and below sea level', () => {
    let wet = 0;
    for (let s = 0; s < 800 && wet < 40; s++) {
      const i = 8 + Math.floor(rand(81, s) * (dem.n - 16));
      const j = 8 + Math.floor(rand(82, s) * (dem.n - 16));
      if (data[j * dem.n + i]! > 0) continue; // wet is `h <= 0` (see demMap)
      const x = tx(i);
      const z = tx(j);
      // The detail term is masked by height in metres, so away from the shore the floor
      // stays exactly at the surveyed level minus the rebuilt depth, in every cut.
      // Inside the R1e shore band the floor is the shore dip or the chamfer shelf,
      // whichever is deeper, so exactness is the bound for the rest of the sea; what the
      // band has to keep is that the floor stays SMOOTH across the coarse tent's texel
      // lines and never shows above the water.
      const inBand = Math.abs(data[j * dem.n + i]!) < DEM_V1.shoreTopM;
      if (!inBand) expect(real.heightAt(x, z, CUT_FULL)).toBeCloseTo(real.macroAt(x, z, CUT_FULL), 6);
      const h = real.heightAt(x, z, CUT_FULL);
      const hn = real.heightAt(x + 2, z, CUT_FULL);
      // Only when BOTH samples are under water: at the waterline the ground may climb
      // steeply (that is the beach), the seabed may not step at the tent's texel lines.
      if (h < -0.05 && hn < -0.05) expect(Math.abs(hn - h)).toBeLessThan(0.15);
      expect(h).toBeLessThanOrEqual(0.001);
      wet++;
    }
    expect(wet).toBeGreaterThanOrEqual(40);
  });

  it('damps the procedural detail on real ground but keeps some', () => {
    const cap = HEIGHT_V1.detailAmpM * DEM_V1.detailScaleOnDem;
    let dry = 0;
    let spread = 0;
    for (let s = 0; s < 500 && dry < 60; s++) {
      const i = 8 + Math.floor(rand(91, s) * (dem.n - 16));
      const j = 8 + Math.floor(rand(92, s) * (dem.n - 16));
      if (data[j * dem.n + i]! <= HEIGHT_V1.detailSeaHighM) continue;
      const x = tx(i);
      const z = tx(j);
      const bump = real.heightAt(x, z, CUT_FULL) - real.macroAt(x, z, CUT_FULL);
      expect(Math.abs(bump)).toBeLessThanOrEqual(cap + 1e-4);
      spread += Math.abs(bump);
      dry++;
    }
    expect(dry).toBeGreaterThanOrEqual(60);
    // Not zeroed: the ground still gets its 0.3-16 m undulation (T1 spec).
    expect(spread / dry).toBeGreaterThan(0.2);
  });

  it('shares a border between two LOD lattices bit-for-bit over real data', () => {
    // The T0b seam gate, re-run where the window is: a fine grid and a coarse one
    // that share the line x = -936 and z = -1000 must agree in all three cuts.
    const a = new Float32Array(3 * 65 * 65);
    const b = new Float32Array(3 * 17 * 17);
    real.sampleCuts(-1000, -1000, 2, 65, a);
    real.sampleCuts(-1000, -1000, 8, 17, b);
    for (let k = 0; k < 17; k++) {
      for (let ch = 0; ch < 3; ch++) {
        // Column x = -936 (a index 32, b index 8) along z = -1000 + 8k.
        expect(a[(4 * k * 65 + 32) * 3 + ch]).toBe(b[(k * 17 + 8) * 3 + ch]);
        // Row z = -1000 (index 0) along x.
        expect(a[(0 * 65 + 4 * k) * 3 + ch]).toBe(b[(0 * 17 + k) * 3 + ch]);
      }
    }
  });
});
