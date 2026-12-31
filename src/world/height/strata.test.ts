/**
 * strata.test.ts - the PT2 gate tests for the ported terrace transform:
 * country without mountains is bit-identical (the fast path the macro bake
 * depends on), mountains really get shaped and stay inside half a bench, the
 * LOD rule holds (a bench's RISER is never drawn thinner than minCells lattice
 * cells - the PT1b crease rule), seams stay bit-exact, and the bake does not
 * blow up. */

import { describe, expect, it } from 'vitest';
import { StrataV1, fitAmp } from './strata';
import { HeightV1 } from './height';
import { STRATA_V1, type StrataTuning } from '../../config/terrain';

const OFF: StrataTuning = { ...STRATA_V1, enabled: false };
/** STRATA_V1 ships `strength: 0` (: the horizontal beds read as
 * "jelly stripes"; T3 re-decides). The transform is still the thing under test
 * here, so these tests run the PT2 tuning with the shaping turned back on - and
 * one test below pins that the SHIPPED tuning really is inert. */
const ACTIVE: StrataTuning = { ...STRATA_V1, enabled: true, strength: 0.68, bandContrast: 0.35 };
const strata = new StrataV1(7, ACTIVE);
const on = new HeightV1(7, undefined, ACTIVE);
const plain = new HeightV1(7, undefined, OFF);

/** A point the area noise has opened (so `apply` is not short-circuiting). */
function openPoint(): { x: number; z: number } {
  for (let i = 0; i < 20_000; i++) {
    const x = -7000 + i * 7.13;
    const z = -7000 + ((i * 977) % 14000);
    if (strata.areaMask(x, z) > 0.9) return { x, z };
  }
  throw new Error('no open area on seed 7');
}

describe('strata (PT2)', () => {
  it('bench thickness comes from count over reliefRefM', () => {
    expect(strata.benchM()).toBeCloseTo(STRATA_V1.reliefRefM / STRATA_V1.count, 6);
  });

  it('disabled tuning is a no-op', () => {
    const off = new StrataV1(7, OFF);
    expect(off.apply(123.4, 10, 20, 2, 0)).toBe(123.4);
  });

  it('the shipped tuning shapes nothing (strata is off until T3)', () => {
    expect(STRATA_V1.strength).toBe(0);
    expect(STRATA_V1.bandContrast).toBe(0);
    const shipped = new HeightV1(7);
    for (let i = 0; i < 60; i++) {
      const x = -7000 + i * 233;
      const z = -7000 + ((i * 613) % 14000);
      expect(shipped.heightAt(x, z)).toBe(plain.heightAt(x, z));
    }
  });

  it('the mask gates on slope and area', () => {
    const { x, z } = openPoint();
    expect(strata.maskAt(x, z, 0)).toBe(0);
    expect(strata.maskAt(x, z, STRATA_V1.slopeLow)).toBe(0);
    expect(strata.maskAt(x, z, STRATA_V1.slopeHigh)).toBeCloseTo(strata.areaMask(x, z), 6);
    // a closed area never shapes, however steep
    expect(strata.maskAt(0, -400, 10)).toBe(0);
    expect(strata.apply(200, 0, -400, 10, 0)).toBe(200);
  });

  it('fitAmp fades a feature the lattice cannot hold', () => {
    expect(fitAmp(10, 3, 0)).toBe(1); // the raw field keeps everything
    expect(fitAmp(3 * 8, 3, 8)).toBe(0); // exactly minCells cells: still out
    expect(fitAmp(2 * 3 * 8, 3, 8)).toBe(1); // 2x minCells: fully in
    expect(fitAmp(4 * 8, 3, 8)).toBeGreaterThan(0);
    expect(fitAmp(4 * 8, 3, 8)).toBeLessThan(1);
  });

  it('ground outside the area noise is bit-identical (the fast path)', () => {
    // The gate the macro-bake cost depends on: where the area noise is closed
    // the transform returns the input unchanged, so most of the world - sea,
    // plains, valleys - is the same field it was before PT2, to the bit.
    let closed = 0;
    let total = 0;
    for (let i = 0; i < 90; i++) {
      for (let j = 0; j < 90; j++) {
        const x = -6800 + i * 151;
        const z = -6800 + j * 167;
        total++;
        if (strata.areaMask(x, z) !== 0) continue;
        closed++;
        expect(plain.heightAt(x, z)).toBe(on.heightAt(x, z));
      }
    }
    console.log(`area noise closed on ${((100 * closed) / total).toFixed(1)} % of the world`);
    expect(closed / total).toBeGreaterThan(0.2);
  });

  it('the walk route barely moves: gentle ground keeps its height', () => {
    // walks the walk_path pose (seed 7, from (-100,80) toward the peak on
    // yaw -1.37). The renderer and the player sample the SAME field, so a moved
    // route is not a bug - but if it moved by metres the P1.6 shots and the
    // slope tests would be describing a different hill.
    let maxD = 0;
    for (let s = 0; s <= 900; s += 10) {
      const x = -100 + Math.sin(-1.37) * s;
      const z = 80 + Math.cos(-1.37) * s;
      maxD = Math.max(maxD, Math.abs(on.heightAt(x, z) - plain.heightAt(x, z)));
    }
    console.log(`walk_path route moved at most ${maxD.toFixed(2)} m`);
    expect(maxD).toBeLessThan(1);
  });

});

describe('strata (PT2) shaping', () => {
  it('mountains do get shaped, and by at most half a local bench', () => {
    const bench = strata.benchM();
    let shapedCount = 0;
    let maxDelta = 0;
    for (let i = 0; i < 70; i++) {
      for (let j = 0; j < 70; j++) {
        const x = -7000 + i * 200;
        const z = -7000 + j * 200;
        const d = on.heightAt(x, z) - plain.heightAt(x, z);
        if (Math.abs(d) > 0.01) shapedCount++;
        maxDelta = Math.max(maxDelta, Math.abs(d));
      }
    }
    console.log(`strata covers ${((100 * shapedCount) / 4900).toFixed(1)} % of the world`);
    expect(shapedCount).toBeGreaterThan(20);
    // the widest local bench the spacing jitter can make, halved
    expect(maxDelta).toBeLessThanOrEqual(
      bench * (1 + STRATA_V1.spacingJitter) * 0.5 + 1e-6
    );
  });

  it('LOD rule: a bench is drawn only while its riser spans minCells cells', () => {
    const { x, z } = openPoint();
    const bench = strata.benchM();
    // the move depends on where inside a bench the point sits, so sample the
    // whole phase range and take the largest
    const maxMove = (slope: number, step: number): number => {
      let m = 0;
      for (let k = 0; k < 16; k++) {
        const h0 = 40 + (k * bench) / 16;
        m = Math.max(m, Math.abs(strata.apply(h0, x, z, slope, step, 1) - h0));
      }
      return m;
    };
    // slopes above slopeHigh, where the slope mask is fully open: the lattice
    // rule is only observable there (the mask itself is its own test)
    for (const slope of [0.9, 1.6, 3.0]) {
      for (const step of [1, 2, 4, 8, 16, 32, 64, 128, 256]) {
        // the lattice has to resolve the riser: smoothness of the bench run
        const cells = (STRATA_V1.smoothness * bench) / slope / step;
        const moved = maxMove(slope, step);
        const amp = fitAmp((STRATA_V1.smoothness * bench) / slope, STRATA_V1.minCells, step);
        // never more than the fade allows: half a bench plus the wobble, at full
        // strength and mask
        expect(moved, `slope ${slope} step ${step}`).toBeLessThanOrEqual(
          amp * ACTIVE.strength * bench * (0.5 + STRATA_V1.dipWave) + 1e-9
        );
        // unresolvable: exactly nothing, so the morph cannot snap
        if (cells <= STRATA_V1.minCells) expect(moved, `slope ${slope} step ${step}`).toBe(0);
        // well resolved: it must actually be there
        if (cells >= 2 * STRATA_V1.minCells) expect(moved, `slope ${slope} step ${step}`).toBeGreaterThan(1);
      }
    }
  });

  it('the riser slide keeps the terrace monotone in height', () => {
    // `center` moves while `t` advances; if the slide outran the riser the bed
    // would fold (two heights for one input), which draws as a vertical flap.
    // The rule is spacingJitter * 2pi / bedPeriod below the riser's own slope,
    // and the clamp in strataJitter is what guarantees it - so sweep h through
    // several beds at a fixed point and require a non-decreasing output.
    const { x, z } = openPoint();
    const bench = strata.benchM();
    const slope = 1.2;
    let prev = -Infinity;
    for (let i = 0; i <= 600; i++) {
      const h = -bench + (i / 600) * 6 * bench;
      const y = strata.apply(h, x, z, slope, 1, 1, slope);
      expect(
        y,
        `h ${h.toFixed(1)} -> ${y.toFixed(3)} < ${prev.toFixed(3)}`
      ).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = y;
    }
  });

  it('the shaped field stays continuous (no cell-scale spikes)', () => {
    const { x, z } = openPoint();
    // one bench is the largest single step the transform can make, so a
    // step-to-step jump larger than that along a 4 m scanline would mean a
    // discontinuity, not a riser
    let maxSecond = 0;
    let prev = on.heightAt(x, z);
    let prev2 = on.heightAt(x + 4, z);
    for (let i = 2; i < 200; i++) {
      const cur = on.heightAt(x + i * 4, z);
      maxSecond = Math.max(maxSecond, Math.abs(cur - 2 * prev2 + prev));
      prev = prev2;
      prev2 = cur;
    }
    expect(maxSecond).toBeLessThan(strata.benchM());
  });

});

describe('strata (PT2) seams and cost', () => {
  it('tile seams stay bit-exact with strata on', () => {
    const n = 33;
    const a = new Float32Array(n * n);
    const b = new Float32Array(n * n);
    // B starts exactly on A's last column, so those samples must be identical
    on.sampleGrid(1000, 1000, 8, n, a);
    on.sampleGrid(1000 + 32 * 8, 1000, 8, n, b);
    for (let j = 0; j < n; j++) expect(b[j * n]!).toBe(a[j * n + 32]!);
  });

  // The terrace costs four extra macroTerm calls wherever the cheap gates pass
  // (: 116 ms vs 40 ms for a 256^2 grid at 4 m). The bar is
  // what the startup budget can absorb: this bake runs in the worker pool, and
  // the 1024^2 version of it is what the loading screen waits on.
  it('the macro bake does not cost more than 3.5x the unshaped one', () => {
    const n = 256;
    const buf = new Float32Array(n * n);
    // Warm both paths first: this box is shared, and without it the pass that
    // happens to run first pays the JIT warm-up and cold-start noise decides
    // the RATIO, which is what this gate is about (see the numbers above).
    on.sampleGrid(-3000, -5000, 4, n, buf);
    plain.sampleGrid(-3000, -5000, 4, n, buf);
    /* Min of N per path: single-shot ratios flake under load (a 220 ms
     * shaped spike vs the 193 ms bar failed, then passed). Scheduler
     * interference can only INFLATE a pass, so the min of 3 is the stable
     * statistic; cost ~3x(116+40) ms, inside the 120 s test timeout. */
    const bestMs = (fn: () => void): number => {
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        fn();
        best = Math.min(best, performance.now() - t);
      }
      return best;
    };
    // No view: the macro bake is camera-independent (TERRAIN_GUIDE R1), so the
    // startup bake pays for the full field.
    const shapedMs = bestMs(() => on.sampleGrid(-3000, -5000, 4, n, buf));
    const plainMs = bestMs(() => plain.sampleGrid(-3000, -5000, 4, n, buf));
    console.log(`strata macro cost: ${shapedMs.toFixed(0)} ms vs ${plainMs.toFixed(0)} ms`);
    expect(shapedMs).toBeLessThan(plainMs * 3.5);
  }, 120_000);
});
