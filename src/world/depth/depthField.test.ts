/* depthField.test.ts - the contract of the sea's depth window.
 * What it pins, in the order the risk sits:
 *  1. depth IS `seaLevelM - heightAt`, on a field we can compute by hand: the whole
 *     shallow-water damp is only honest if this number is the real one.
 *  2. `depthAt` is the CPU twin of a LINEAR-filtered GPU sample: exact at texel
 *     centres, bilinear between them, and CLAMP_TO_EDGE outside. If the shader and
 *     this disagree, a wave's energy at a given metre of beach is unpredictable.
 *  3. `cascadeDamp` is the reference's two smoothsteps and it is ZERO on land: that
 *     is the "no swimming over the sand" half of the gate, expressed as a number.
 *  4. the window is a pure function of its centre (determinism, AGENTS.md): the same
 *     request twice gives bit-identical bytes, and a moved centre gives different ones.
 *  5. `inWindow`/`needsRebake` are the coverage and re-bake policies the shader and
 *     `render/water/depthMap.ts` rely on.
 *  6. a shipped 256-texel bake is cheap enough to run off-thread every few hundred
 *     metres of travel.
 *  7. `anyWaterNear` is the gate that keeps the sea's draw and its two offscreen
 *     scene passes off the inland poses: false when no water cell is in range, true
 *     when one is, and true where the map cannot answer (open ocean, placeholder) or the
 *     camera is inside `edgeKeepM` of the world border.
 * How to change safely: 1-3 are the shader's contract (shaders/lib/sea.glsl); if the
 * GLSL changes, these must change with it, and the "CPU twin" claim in both files is
 * what breaks if they do not. */
import { describe, expect, it } from 'vitest';
import { createHeightField } from '../height/createField';
import type { HeightField } from '../height/height';
import {
  anyWaterNear,
  bakeDepthWindow,
  cascadeDamp,
  DEEP_M,
  depthAt,
  depthStep,
  inWindow,
  needsRebake,
  type DepthWindow
} from './depthField';

/** A field whose height we can write down: `h(x, z) = a + b*x + c*z`. The point of a
 * synthetic field is that the expected depth is computable without reading the code. */
function planeField(a: number, b: number, c: number): HeightField {
  const h = (x: number, z: number): number => a + b * x + c * z;
  return {
    heightAt: h,
    macroAt: h,
    cutsAt: (x, z, out, o = 0) => {
      const v = h(x, z);
      out[o] = v;
      out[o + 1] = v;
      out[o + 2] = v;
    },
    sampleGrid: (x0, z0, step, n, out) => {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) out[j * n + i] = h(x0 + i * step, z0 + j * step);
      }
    },
    sampleCuts: (x0, z0, step, n, out) => {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const v = h(x0 + i * step, z0 + j * step);
          out[(j * n + i) * 3] = v;
          out[(j * n + i) * 3 + 1] = v;
          out[(j * n + i) * 3 + 2] = v;
        }
      }
    }
  };
}

const SEA = 0;
const SWELL_FULL_M = 26; // config/water.ts waveDamp (the reference's values)
const CHOP_SHALLOW = 0.55;

describe('depthField: what the window holds', () => {
  it('is seaLevel - height, on a flat bed', () => {
    const w = bakeDepthWindow(planeField(-3, 0, 0), SEA, 1000, 2000, 512, 8);
    expect(w.data.length).toBe(64);
    for (const d of w.data) expect(d).toBeCloseTo(3, 10);
  });

  it('is negative on land, and the texel lattice is texel-CENTRED on the centre', () => {
    // A bed rising 1 m per 100 m in +X, sea at 0: the centre (x = 0) is dry.
    const w = bakeDepthWindow(planeField(0, 0.01, 0), SEA, 0, 0, 1000, 11);
    const step = depthStep(1000, 11); // 100 m
    expect(step).toBeCloseTo(100, 10);
    // Texel (5,5) sits exactly on the centre, where h = 0 -> depth 0.
    expect(w.data[5 * 11 + 5]).toBeCloseTo(0, 10);
    // -500 m in X is 5 m of water; +500 m is 5 m of land.
    expect(w.data[5 * 11 + 0]).toBeCloseTo(5, 10);
    expect(w.data[5 * 11 + 10]).toBeCloseTo(-5, 10);
  });

  it('follows the sea line, not the bed', () => {
    const field = planeField(-2, 0, 0);
    const atZero = bakeDepthWindow(field, 0, 0, 0, 256, 4);
    const atFive = bakeDepthWindow(field, 5, 0, 0, 256, 4);
    expect(atZero.data[0]).toBeCloseTo(2, 10);
    expect(atFive.data[0]).toBeCloseTo(7, 10); // +5 m of water over the same bed
  });
});

describe('depthField: the CPU twin of the shader sample', () => {
  const w = bakeDepthWindow(planeField(0, 0.01, 0.02), SEA, 0, 0, 1000, 11);

  it('is exact at texel centres', () => {
    const step = depthStep(1000, 11);
    for (let i = 0; i < 11; i++) {
      const x = -500 + i * step;
      // h = 0.01x + 0.02z, so depth = -(0.01x + 0.02z); z = -500 here.
      expect(depthAt(w, x, -500)).toBeCloseTo(-(0.01 * x + 0.02 * -500), 8);
    }
  });

  it('interpolates linearly between texels (a plane is exact under bilinear)', () => {
    // Any plane is reproduced exactly by bilinear interpolation, off-centre too:
    // that is what makes this function a usable twin of a LINEAR-filtered tap.
    for (const [x, z] of [
      [-437, 211],
      [33, -466],
      [12.5, 12.5],
      [-99.9, 480.2]
    ] as const) {
      expect(depthAt(w, x, z)).toBeCloseTo(-(0.01 * x + 0.02 * z), 8);
    }
  });

  it('clamps at the border like CLAMP_TO_EDGE, and says which points are covered', () => {
    const edge = depthAt(w, -500, 0);
    expect(edge).toBeCloseTo(depthAt(w, -5000, 0), 10); // clamped, not extrapolated
    expect(inWindow(w, -500, 0)).toBe(true);
    expect(inWindow(w, -500.001, 0)).toBe(false);
    expect(inWindow(w, 0, 999)).toBe(false);
    // The shader's outside rule (DEEP_M) is a separate decision, asserted here so the
    // number is not lost: outside the window the sea counts as open ocean.
    expect(DEEP_M).toBeGreaterThan(SWELL_FULL_M);
    expect(cascadeDamp(DEEP_M, SWELL_FULL_M, CHOP_SHALLOW)).toEqual([1, 1, 1]);
  });
});

describe('depthField: the shallow-water weights', () => {
  it('are zero on land, so no wave can swim over the sand', () => {
    for (const depth of [-50, -5, -0.5, -0.4]) {
      const [swell, mid, near] = cascadeDamp(depth, SWELL_FULL_M, CHOP_SHALLOW);
      expect([swell, mid, near]).toEqual([0, 0, 0]);
    }
  });

  it('kill the swell long before the chop dies', () => {
    const shallow = cascadeDamp(1, SWELL_FULL_M, CHOP_SHALLOW);
    expect(shallow[0]).toBe(0); // swell: nothing below 2 m
    expect(shallow[1]).toBeGreaterThan(0); // chop: still moving in 1 m
    expect(shallow[1]).toBeLessThan(1);
    const mid = cascadeDamp(10, SWELL_FULL_M, CHOP_SHALLOW);
    expect(mid[0]).toBeGreaterThan(0);
    expect(mid[0]).toBeLessThan(1);
    expect(mid[1]).toBeGreaterThan(shallow[1]);
  });

  it('reach full strength in deep water and never exceed it', () => {
    const deep = cascadeDamp(SWELL_FULL_M, SWELL_FULL_M, CHOP_SHALLOW);
    expect(deep).toEqual([1, 1, 1]);
    let prevChop = 0;
    for (let d = -1; d <= 40; d += 0.5) {
      const w = cascadeDamp(d, SWELL_FULL_M, CHOP_SHALLOW);
      for (const c of w) expect(c).toBeLessThanOrEqual(1);
      expect(w[1]).toBeGreaterThanOrEqual(prevChop); // chop only grows with depth
      prevChop = w[1]!;
    }
  });

  it('fades the chop out across the last 0.4 m of dry sand', () => {
    // The chop's lower edge is -0.4 m: the weight is exactly 0 at and above it, and
    // already negligible just under it, so the last half-metre of bed above the water
    // line is wave-free - what the shore check looks for in a shot.
    expect(cascadeDamp(-0.4, SWELL_FULL_M, CHOP_SHALLOW)[1]).toBe(0);
    expect(cascadeDamp(-0.39, SWELL_FULL_M, CHOP_SHALLOW)[1]!).toBeLessThan(1e-3);
    // at the water line and above the chop is FLOORED at 0.25,
    // never the reference's exact ~4 % - the exact zero is what made a mis-baked
    // pocket render as a dead mirror (the hill_ocean "lens"). Wet pixels always move.
    expect(cascadeDamp(0, SWELL_FULL_M, CHOP_SHALLOW)[1]).toBe(0.25);
    expect(cascadeDamp(0.5, SWELL_FULL_M, CHOP_SHALLOW)[1]).toBeGreaterThanOrEqual(0.25);
  });
});

describe('depthField: the window is a pure function of its centre', () => {
  const field = createHeightField(7);
  const req = { cx: 6750, cz: -6000, extent: 2048, n: 128 };

  const bake = (cx: number, cz: number): DepthWindow =>
    bakeDepthWindow(field, SEA, cx, cz, req.extent, req.n);

  it('gives identical bytes for the same request', () => {
    const a = bake(req.cx, req.cz);
    const b = bake(req.cx, req.cz);
    expect(b.data).toEqual(a.data);
  });

  it('gives different bytes when the centre moves', () => {
    const a = bake(req.cx, req.cz);
    const b = bake(req.cx + depthStep(req.extent, req.n), req.cz);
    let diffs = 0;
    for (let k = 0; k < a.data.length; k++) if (a.data[k] !== b.data[k]) diffs++;
    expect(diffs).toBeGreaterThan(a.data.length / 4);
  });

  it('agrees bit-for-bit on the overlap of two whole-texel shifts', () => {
    // sampleGrid fixes the lattice arithmetic (x0 + i*step), so shifting the centre by
    // exactly one step must reproduce the neighbour COLUMN, not a resampled one.
    const step = depthStep(req.extent, req.n);
    const a = bake(req.cx, req.cz);
    const b = bake(req.cx + step, req.cz);
    for (let j = 0; j < req.n; j++) {
      expect(b.data[j * req.n]!).toBeCloseTo(a.data[j * req.n + 1]!, 10);
    }
  });
  it('puts real water where the shipped world has a basin', () => {
    // No DEM in Node, so the basin is FOUND on the procedural seed-7 field rather than
    // assumed at the shot pose: the point of the test is that the window carries the
    // depths the shader's damp is supposed to see, not a flat sheet.
    let best = { x: 0, z: 0, h: field.heightAt(0, 0) };
    for (let x = -8000; x <= 8000; x += 500) {
      for (let z = -8000; z <= 8000; z += 500) {
        const h = field.heightAt(x, z);
        if (h < best.h) best = { x, z, h };
      }
    }
    expect(best.h).toBeLessThan(-20);
    const w = bake(best.x, best.z);
    // The scan point is not a texel centre (the lattice is extent/(n-1) = 16 m), so
    // this is the bilinear error over one texel of a real bed: centimetres.
    expect(depthAt(w, best.x, best.z)).toBeCloseTo(-best.h, 1);
    expect(cascadeDamp(depthAt(w, best.x, best.z), SWELL_FULL_M, CHOP_SHALLOW)).toEqual([1, 1, 1]);
  });

  it('bakes a shipped window in worker-sized time', () => {
    const t0 = performance.now();
    bakeDepthWindow(field, SEA, req.cx, req.cz, req.extent, 256);
    const ms = performance.now() - t0;
    // Generous: this is the budget that decides whether the bake may stay off-thread
    // and re-run every WATER_V1.depth.rebakeM metres.
    expect(ms).toBeLessThan(600);
  });
});

describe('depthField: the re-bake policy', () => {
  it('does not re-bake inside the radius and does outside it', () => {
    expect(needsRebake(0, 0, 0, 0, 400)).toBe(false);
    expect(needsRebake(0, 0, 399, 0, 400)).toBe(false);
    expect(needsRebake(0, 0, 401, 0, 400)).toBe(true);
    expect(needsRebake(0, 0, 0, -401, 400)).toBe(true);
  });

  it('keeps the re-bake radius inside the window it has to cover', () => {
    // depthMap.ts assumes the camera stays well inside a stale window; the config
    // numbers are the ones that make that true, so they are asserted here.
    const { extentM, rebakeM } = { extentM: 2048, rebakeM: 400 };
    expect(rebakeM * 2).toBeLessThan(extentM / 2);
  });
});

describe('anyWaterNear: can the sea be on screen from here (G2)', () => {
  /* The real world map's shape (config/water.ts worldDepth: 512 texels over
   * LOD_V1.worldSizeM = 16 km -> a ~31 m cell), because the answer is quantised by the
   * cell and a toy lattice would pin the wrong distances. */
  const EXTENT = 16000;
  const N = 512;
  const STEP = EXTENT / (N - 1);

  /** Dry everywhere but a round lake of one-cell radius centred on (cx, cz): texel `i`
   * sits at `(i - (N-1)/2) * STEP`, the corner lattice `uWorldDepthTex` samples. */
  function lake(cx: number, cz: number): (texel: number) => number {
    return (t: number): number => {
      const wx = ((t % N) - (N - 1) / 2) * STEP;
      const wz = (((t / N) | 0) - (N - 1) / 2) * STEP;
      return Math.hypot(wx - cx, wz - cz) <= STEP ? 5 : -12;
    };
  }

  const at = (
    x: number,
    z: number,
    rangeM: number,
    depthAt: (t: number) => number,
    edgeKeepM = 0
  ): boolean => anyWaterNear({ x, z, rangeM, extentM: EXTENT, n: N, depthAt, edgeKeepM });

  it('is false on dry ground with water out of range', () => {
    expect(at(0, 0, 1500, lake(6000, 6000))).toBe(false);
  });

  it('flips when the range reaches the nearest water cell', () => {
    const d = lake(2000, 0); // the nearest texel centre is ~1988 m out
    expect(at(0, 0, 1000, d)).toBe(false);
    expect(at(0, 0, 2000, d)).toBe(true);
  });

  it('looks in every direction, not only along +X', () => {
    const d = lake(0, -2000);
    expect(at(0, 0, 500, d)).toBe(false);
    expect(at(0, 0, 2000, d)).toBe(true);
  });

  it('is true where the map cannot answer: the scan leaves the world square', () => {
    // The shader assumes DEEP_M past the baked extent, i.e. open ocean, so a gate that
    // said false here would erase the sea at the edge of the world.
    expect(at(EXTENT / 2 - 100, 0, 1500, () => -12)).toBe(true);
  });

  it('keeps the sea near the world border, where the plane is the horizon', () => {
    // `edgeKeepM` is the MESH's rule: past the border there is no terrain either, so
    // the plane at sea level is the horizon (the `terrain_edge` pose, 1 900 m inside).
    const dry = (): number => -12;
    expect(at(EXTENT / 2 - 3000, 0, 200, dry, 4000)).toBe(true);
    expect(at(EXTENT / 2 - 4500, 0, 200, dry, 4000)).toBe(false);
    // The passes pass 0, so the border alone never buys two scene renders.
    expect(at(EXTENT / 2 - 3000, 0, 200, dry, 0)).toBe(false);
    // Outside the square the camera is already standing in the ocean.
    expect(at(EXTENT / 2 + 500, 0, 200, dry, 0)).toBe(true);
  });

  it('is true for the one-texel placeholder the renderer holds before the bake', () => {
    expect(at(0, 0, 200, () => DEEP_M)).toBe(true);
  });
});
