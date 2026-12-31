/* horizonBake.test.ts - the CPU twin of the bake fragment, pinned on a synthetic
 * ridge. The bake itself only runs on a GPU (tools/horizon_probe.mjs checks the
 * real texels against these functions); what this file guards is the maths both
 * sides claim to implement: the step schedule, the azimuth basis, the eye lift,
 * the max-over-the-ray rule, and the bilinear/clamp sampling that LinearFilter does. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { REAL_V1 } from '../../config/realism';
import {
  demSampleCpu, horizonAzimuth, horizonTanCpu, uHorizon, uHorizonA, uHorizonB, type HorizonMarch
} from './horizonBake';

const N = 256;
const CELL_M = 4;
const SPAN_M = N * CELL_M; // 1024 m, and texel centres land on even metres

/** Flat ground with a 100 m wall standing east: texel i = 228 (centre x = 402 m)
 * is the first wall column, so a ray east from the origin meets it at exactly 402 m. */
function ridgeGrid(): Float32Array {
  const g = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = -SPAN_M / 2 + (i + 0.5) * CELL_M;
      g[j * N + i] = x >= 400 ? 100 : 0;
    }
  }
  return g;
}

const WALL_TAN = 100 / 402; // the brief's "a 100 m wall 400 m east gives tan 0.25"

const march = (over: Partial<HorizonMarch> = {}): HorizonMarch => ({
  steps: 1, firstStepM: 402, stepGrowth: 1, maxDistM: 402, eyeLiftM: 0, ...over
});

describe('the horizon bake CPU twin (CP1.8)', () => {
  it('a 100 m wall 400 m east reads tan 0.25 at az = 90 deg', () => {
    const tan = horizonTanCpu(ridgeGrid(), N, SPAN_M, 0, 0, horizonAzimuth(2), march());
    expect(tan).toBeCloseTo(WALL_TAN, 6);
    expect(tan).toBeCloseTo(0.25, 2); // the pin the brief names, to texel resolution
    expect(tan / 4).toBeLessThan(1); // the RGBA8 encode /4 does not saturate here
  });

  it('looks the other way and sees nothing', () => {
    expect(horizonTanCpu(ridgeGrid(), N, SPAN_M, 0, 0, horizonAzimuth(6), march())).toBe(0);
  });

  it('stands on flat ground and sees nothing in any azimuth', () => {
    const flat = new Float32Array(N * N).fill(42);
    for (let i = 0; i < 8; i++) {
      expect(horizonTanCpu(flat, N, SPAN_M, 0, 0, horizonAzimuth(i), march({ steps: 40 }))).toBe(0);
    }
  });

  it('lifts the eye by eyeLiftM, so a hollow is not sky (CP1.8 knob)', () => {
    const tan = horizonTanCpu(
      ridgeGrid(), N, SPAN_M, 0, 0, horizonAzimuth(2), march({ eyeLiftM: REAL_V1.horizon.eyeLiftM })
    );
    expect(tan).toBeCloseTo((100 - REAL_V1.horizon.eyeLiftM) / 402, 6);
    expect(tan).toBeLessThan(WALL_TAN);
  });

  it('takes the MAX over the ray: a near peak wins over a far wall', () => {
    const g = ridgeGrid();
    // a 120 m peak on the texel centred at x = 202 m: nearer, and taller in
    // tangent than the wall (120/202 > 100/402). Texel centres are even metres,
    // so every step here lands on one and no bilinear blend blurs the pin.
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = -SPAN_M / 2 + (i + 0.5) * CELL_M;
        if (Math.abs(x - 202) < CELL_M / 2) g[j * N + i] = 120;
      }
    }
    const peakOnly = horizonTanCpu(g, N, SPAN_M, 0, 0, horizonAzimuth(2), march({ firstStepM: 202 }));
    expect(peakOnly).toBeCloseTo(120 / 202, 6);
    const wallOnly = horizonTanCpu(g, N, SPAN_M, 0, 0, horizonAzimuth(2), march());
    expect(wallOnly).toBeCloseTo(WALL_TAN, 6);
    const both = horizonTanCpu(
      g, N, SPAN_M, 0, 0, horizonAzimuth(2), march({ steps: 2, firstStepM: 202, stepGrowth: 2 })
    );
    expect(both).toBeCloseTo(120 / 202, 6); // the ray's maximum, not its last sample
  });

  it('stops marching at maxDistM however many steps it is given', () => {
    const tan = horizonTanCpu(
      ridgeGrid(), N, SPAN_M, 0, 0, horizonAzimuth(2), march({ steps: 40, maxDistM: 200 })
    );
    expect(tan).toBe(0); // the wall is at 402 m, past the cutoff
  });

  it('samples the grid bilinear, clamp-to-edge, on texel centres', () => {
    const g = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) g[j * N + i] = i; // a ramp along +X
    }
    const centre = -SPAN_M / 2 + 3.5 * CELL_M; // texel 3 centre -> exactly 3
    expect(demSampleCpu(g, N, SPAN_M, centre, 0)).toBeCloseTo(3, 6);
    expect(demSampleCpu(g, N, SPAN_M, centre + CELL_M / 2, 0)).toBeCloseTo(3.5, 6);
    // outside the window the grid holds its edge value, it does not wrap or go to 0
    expect(demSampleCpu(g, N, SPAN_M, -SPAN_M * 4, 0)).toBe(0);
    expect(demSampleCpu(g, N, SPAN_M, SPAN_M * 4, 0)).toBe(N - 1);
  });

  it('the eight azimuths are 45 deg apart from north, clockwise', () => {
    expect(horizonAzimuth(0)).toBe(0);
    expect(horizonAzimuth(2)).toBeCloseTo(Math.PI / 2, 6);
    expect(horizonAzimuth(4)).toBeCloseTo(Math.PI, 6);
    expect(horizonAzimuth(7) - horizonAzimuth(6)).toBeCloseTo(Math.PI / 4, 6);
  });

  it('before a bake the uniforms are the identity, not garbage', () => {
    // horizonShade returns 1.0 while w is 0, so an unbaked page is a plain page.
    expect(uHorizon.value.w).toBe(0);
    expect(uHorizon.value.x).toBe(REAL_V1.horizon.strength);
    expect(uHorizon.value.y).toBe(REAL_V1.horizon.softness);
    expect(uHorizonA.value instanceof THREE.DataTexture).toBe(true);
    expect(uHorizonA.value.image).toMatchObject({ width: 1, height: 1 });
    expect(uHorizonB.value.image).toMatchObject({ width: 1, height: 1 });
  });
});
