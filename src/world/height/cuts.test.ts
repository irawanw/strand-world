/* cuts.test.ts - the R2 contract between the bake and the vertex shader.
 * What it pins, in the order the risk sits:
 *  1. cut 0 IS the walk surface, bit-for-bit (`heightAt` === `heightCutAt(.,0)`):
 *     the player must stand on the ground the near field draws.
 *  2. a cut only ever turns OCTAVES off, never up, and never on a term whose
 *     octaves all survive - the shared continental base profile depends on that.
 *  3. `cutForStepM` mirrors the real quadtree ladder (the constant is written by
 *     hand in cuts.ts, so it is asserted against GRID and LOD_V1.k here).
 *  4. the blend's edges and its NESTING: `blend3` must be R2's
 *     `mix(h_low, mix(h_mid, h_full, w1), w2)`, because shaders/lib/cuts.glsl is
 *     written that way and heightProbe.ts reproduces it on the CPU. The other
 *     nesting agrees at the edges and differs in the middle, which is exactly the
 *     range the eye sees while walking, so the edges are not enough.
 *  5. the shipped cuts really are smoother: roughness falls monotonically from
 *     full to mid to low on the seed-7 field, and no cut moves the landform.
 * How to change safely: 1 and 5 are properties of the field; 3 and 4 are
 * cross-module mirrors - change the shader or the constant and this must fail. */
import { describe, expect, it } from 'vitest';
import { HEIGHT_V1, LOD_V1, type HeightCutsTuning } from '../../config/terrain';
import { GRID } from '../../render/terrain/quadtree';
import { HeightV1, shortestOctaveM } from './height';
import {
  blend3,
  blendWeight,
  blendWeights,
  CUT_FULL,
  CUT_LOW,
  CUT_MID,
  cutForStepM,
  cutMask,
  cutWavelengthM,
  LOD_STEP_DIVISOR,
  planarDistanceM,
  type HeightCut,
} from './cuts';

const H = new HeightV1(7);
const OCTAVES = 6;
const BASE_M = 220; // a term whose octaves span 220..6.9 m

/** The three cuts of one point, as the bake stores them. */
function cutsOf(x: number, z: number): Float32Array {
  const out = new Float32Array(3);
  H.cutsAt(x, z, out);
  return out;
}

describe('cut channels', () => {
  it('the full channel is the walk surface, bit-for-bit', () => {
    for (let i = 0; i < 400; i++) {
      const x = -6100 + i * 31.3;
      const z = 4200 - i * 17.9;
      expect(H.heightAt(x, z, CUT_FULL)).toBe(H.heightAt(x, z));
      // the texture is float32, so the stored channel equals the CPU float64 field
      // to float32 precision (the walk surface and the drawn surface are one field)
      expect(cutsOf(x, z)[CUT_FULL]).toBeCloseTo(H.heightAt(x, z), 3);
    }
  });

  it('a cut only removes octaves', () => {
    expect(cutMask(BASE_M, OCTAVES, CUT_FULL)).toBeUndefined(); // fast path
    const mid = cutMask(BASE_M, OCTAVES, CUT_MID)!;
    const low = cutMask(BASE_M, OCTAVES, CUT_LOW)!;
    for (let o = 0; o < OCTAVES; o++) {
      const wl = BASE_M / 2 ** o;
      expect(mid[o]).toBe(wl >= HEIGHT_V1.midCutM ? 1 : 0);
      expect(low[o]).toBe(wl >= HEIGHT_V1.lowCutM ? 1 : 0);
      // coarser cut => never more energy, and never a band the full field lacks
      expect(low[o]!).toBeLessThanOrEqual(mid[o]!);
    }
    // a prefix of 1s then 0s: the cut is a low-pass, not a comb
    if (mid.includes(0))
      expect(mid.slice(mid.indexOf(0)).every((v) => v === 0)).toBe(true);
  });

  it('the continental base profile survives every cut (the shared-base claim)', () => {
    // height.ts computes the base profile ONCE per point and shares it across the
    // three channels; that is only legal while no continental octave is ever cut.
    const shortest = shortestOctaveM(
      HEIGHT_V1.continentalWavelengthM,
      HEIGHT_V1.continentalOctaves,
    );
    expect(shortest).toBeGreaterThan(HEIGHT_V1.lowCutM);
    const mask = cutMask(
      HEIGHT_V1.continentalWavelengthM,
      HEIGHT_V1.continentalOctaves,
      CUT_LOW,
    )!;
    expect(mask.every((v) => v === 1)).toBe(true);
  });

  it('cutForStepM mirrors the quadtree ladder', () => {
    // the constant in cuts.ts is written by hand from GRID and LOD_V1.k
    expect(LOD_STEP_DIVISOR).toBe((GRID - 1) * LOD_V1.k);
    // the shipped ladder: every node size the CDLOD can produce
    for (let level = 0; level <= 9; level++) {
      const step = LOD_V1.worldSizeM / 2 ** level / (GRID - 1);
      const d = step * LOD_STEP_DIVISOR;
      const want: HeightCut =
        d <= HEIGHT_V1.fullToMidFarM
          ? CUT_FULL
          : d <= HEIGHT_V1.midToLowFarM
            ? CUT_MID
            : CUT_LOW;
      expect(cutForStepM(step), `level ${level} step ${step}`).toBe(want);
    }
    // and the ladder really does reach the coarse channel, or h_low is dead code
    expect(cutForStepM(LOD_V1.worldSizeM / 2 ** 4 / (GRID - 1))).toBe(CUT_LOW);
  });
});

describe('the distance blend', () => {
  it('is 1 inside near, 0 past far, monotone between', () => {
    expect(blendWeight(10, 100, 200)).toBe(1);
    expect(blendWeight(100, 100, 200)).toBe(1);
    expect(blendWeight(200, 100, 200)).toBe(0);
    expect(blendWeight(500, 100, 200)).toBe(0);
    let prev = 1;
    for (let d = 100; d <= 200; d += 2) {
      const w = blendWeight(d, 100, 200);
      expect(w).toBeLessThanOrEqual(prev);
      prev = w;
    }
    expect(prev).toBe(0);
    // the midpoint of a smoothstep is 0.5
    expect(blendWeight(150, 100, 200)).toBeCloseTo(0.5, 12);
  });

  it('nests exactly as TERRAIN_GUIDE R2 writes it', () => {
    // A tuning where both pairs fade over the same window, so one distance puts
    // both weights at 0.5.
    const t: HeightCutsTuning = {
      ...HEIGHT_V1,
      fullToMidNearM: 100,
      fullToMidFarM: 200,
      midToLowNearM: 100,
      midToLowFarM: 200,
    };
    const w = blendWeights(150, t);
    expect(w.wFull).toBeCloseTo(0.5, 12);
    expect(w.wMid).toBeCloseTo(0.5, 12);
    // h_full 1, h_mid 0.6, h_low 0: R2's nesting gives mix(0, mix(.6, 1, .5), .5)
    // = 0.4. The transposed nesting gives mix(mix(0, .6, .5), 1, .5) = 0.65, so
    // this one value is what ties the TS twin to cuts.glsl.
    expect(blend3(1, 0.6, 0, 150, t)).toBeCloseTo(0.4, 12);
    // three equal channels collapse to that value at any weight - no seams: a
    // shared border vertex has one world position and so one distance
    for (const d of [0, 120, 170, 400]) expect(blend3(7, 7, 7, d, t)).toBeCloseTo(7, 12);
    // and the edges are pure: near = full, far = low
    expect(blend3(1, 0.5, 0.25, 50, t)).toBe(1);
    expect(blend3(1, 0.5, 0.25, 900, t)).toBe(0.25);
  });

  it('keys on the planar distance, not the 3D one', () => {
    expect(planarDistanceM(0, 0, 30, -40)).toBe(50);
    expect(planarDistanceM(10, 20, 10, 20)).toBe(0);
  });
});

describe('the shipped cuts on the seed-7 field', () => {
  /** Mean |second difference| along a `step` lattice: the staircase the vertices
   * would draw at that spacing, i.e. roughness in the sense the alias gate uses. */
  const roughness = (
    cut: HeightCut,
    x0: number,
    z0: number,
    n: number,
    step: number,
  ): number => {
    let sum = 0;
    let cells = 0;
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const at = (di: number, dj: number): number =>
          H.heightAt(x0 + (i + di) * step, z0 + (j + dj) * step, cut);
        sum += Math.abs(at(1, 0) - 2 * at(0, 0) + at(-1, 0));
        sum += Math.abs(at(0, 1) - 2 * at(0, 0) + at(0, -1));
        cells += 2;
      }
    }
    return sum / cells;
  };

  it('gets monotonically smoother from full to mid to low', () => {
    // Land on seed 7 (plains and mountain), sampled at 4 m: if the masks were
    // wired backwards this inverts. Sea spots are deliberately NOT here: below
    // sea level the detail term is faded out, so what is left (continentalness,
    // 300 m and up) no cut touches and the three channels coincide - which the
    // next test pins as the other half of the contract.
    const spots: [number, number][] = [
      [640, 1760],
      [2400, -480],
      [3076, -688],
      [1200, -2600]
    ];
    for (const [x0, z0] of spots) {
      const full = roughness(CUT_FULL, x0, z0, 48, 4);
      const mid = roughness(CUT_MID, x0, z0, 48, 4);
      const low = roughness(CUT_LOW, x0, z0, 48, 4);
      expect(mid, `x ${x0}`).toBeLessThan(full);
      expect(low, `x ${x0}`).toBeLessThan(mid);
      // and the cuts are not the same surface: the detail is really gone
      expect(full - low, `x ${x0}`).toBeGreaterThan(0.01);
    }
  });

  it('leaves the deep sea floor identical in all three channels', () => {
    // Below the detail fade the field is the base profile alone, whose shortest
    // octave (300 m) is above every cut - so the water surface cannot ripple when
    // the blend moves, and the mid/low channels are the same numbers. Sampled on a
    // grid so it is a property of the field, not of a hand-picked point; the count
    // guard keeps it from passing vacuously if the world ever drains.
    let checked = 0;
    for (let i = 0; i < 400; i++) {
      const x = -1200 + i * 13.7;
      const z = -900 + ((i * 397) % 5200);
      if (H.heightAt(x, z) > -8) continue;
      const f = H.heightAt(x, z, CUT_FULL);
      expect(H.heightAt(x, z, CUT_MID), `x ${x}`).toBe(f);
      expect(H.heightAt(x, z, CUT_LOW), `x ${x}`).toBe(f);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('removes detail without moving the landform', () => {
    // A cut is the same surface with a band removed, so its MEAN must sit on the
    // full field's mean: an amplitude re-tune masquerading as a filter would show
    // a systematic bias here long before the roughness test noticed anything.
    let bias = 0;
    let spread = 0;
    const n = 800;
    for (let i = 0; i < n; i++) {
      const x = -7000 + i * 17.3;
      const z = 600 + ((i * 977) % 13000);
      const d = H.heightAt(x, z, CUT_FULL) - H.heightAt(x, z, CUT_LOW);
      bias += d;
      spread = Math.max(spread, Math.abs(d));
    }
    expect(Math.abs(bias / n)).toBeLessThan(5); // no lifted or sunk terrain
    expect(spread).toBeGreaterThan(1); // and the band is really gone
  });

  it('is deterministic', () => {
    const a = cutsOf(1234.5, -678.25);
    const b = cutsOf(1234.5, -678.25);
    expect(a).toEqual(b);
    expect(cutWavelengthM(CUT_MID)).toBe(HEIGHT_V1.midCutM);
    expect(cutWavelengthM(CUT_LOW)).toBe(HEIGHT_V1.lowCutM);
    expect(cutWavelengthM(CUT_FULL)).toBe(0);
  });
});
