/* skirt.test.ts - the rock's ring is smooth, and invisible when there is no
 * rock (docs/G13_HABITAT.md 4 H4).
 * Purpose: pin the three things the shipped world depends on. (1) With no rock
 * field the influence is 0 and every multiplier is EXACTLY 1 / 0, which is what
 * lets the consumers multiply unconditionally. (2) Across the ring the weight
 * never steps: a 1 m ring walked in 1 cm must not jump, because a jump is a line
 * in the picture (the no-pop rule). (3) At the stone the multipliers reach the
 * numbers the composition states as its gate (>= 2x the open ground), so a
 * config edit that weakens the gate shows up here before it shows up in a shot.
 * Inputs: none - the rock field is a one-metre stub, and the real field is
 * covered by rockIndex.test.ts and tools/hab_skirt.mjs.
 * Outputs: the unit rows `npm run check` runs.
 * Invariants: no config import (the ring numbers are passed in, as in the game),
 * and no tolerance on the identity checks: `toBe(1)`, not `toBeCloseTo`.
 * How to change safely: if the falloff shape changes, the ratio measured by
 * tools/hab_skirt.mjs changes with it - re-measure the gate, do not widen a
 * tolerance here. */
import { describe, expect, it } from 'vitest';
import {
  skirtForbMul,
  skirtGrassMul,
  skirtInfluence,
  skirtSoilDarken,
  type RockDistance,
  type RockSkirtShape
} from './skirt';

/** The composition's own ring numbers (config/habitat/compositions/meadowSlope). */
const RING_MIN = 0.5;
const RING_MAX = 1.5;
const RAISE = 0.35;
const GAIN = 2;

/** one stone at the origin, so a position's distance is a hypot */
const oneRock: RockDistance = { distanceM: (x, z) => Math.hypot(x, z) };
const shape: RockSkirtShape = { distance: oneRock, ringMinM: RING_MIN, ringMaxM: RING_MAX };

describe('skirtInfluence', () => {
  it('is nothing at all with no rock field', () => {
    expect(skirtInfluence(null, 0, 0)).toBe(0);
  });

  it('is full against the stone and exactly zero outside the ring', () => {
    expect(skirtInfluence(shape, 0.1, 0)).toBe(1);
    expect(skirtInfluence(shape, RING_MIN, 0)).toBe(1);
    expect(skirtInfluence(shape, RING_MAX, 0)).toBe(0);
    expect(skirtInfluence(shape, RING_MAX + 0.001, 0)).toBe(0);
    expect(skirtInfluence(shape, 400, -400)).toBe(0);
  });

  it('falls across the ring without a step', () => {
    let prev = 1;
    for (let d = RING_MIN; d <= RING_MAX + 1e-9; d += 0.01) {
      const w = skirtInfluence(shape, d, 0);
      expect(w).toBeLessThanOrEqual(prev + 1e-9);
      /* 1 cm of ground never moves the ring by more than 2 %: smoothstep's own
       * steepest slope over a 1 m ring is 1.5 per metre. */
      expect(prev - w).toBeLessThan(0.02);
      prev = w;
    }
    expect(prev).toBeCloseTo(0, 2);
  });

  it('answers the same way twice, and does not care about direction', () => {
    expect(skirtInfluence(shape, 0.9, 0)).toBe(skirtInfluence(shape, 0.9, 0));
    expect(skirtInfluence(shape, 0, 0.9)).toBeCloseTo(skirtInfluence(shape, 0.9, 0), 9);
  });
});

describe('the skirt multipliers', () => {
  it('is exactly the identity where the ring is not', () => {
    expect(skirtGrassMul(0, RAISE)).toBe(1);
    expect(skirtForbMul(0, GAIN)).toBe(1);
    expect(skirtSoilDarken(0, 0.25)).toBe(0);
  });

  it('reaches the gate the composition states', () => {
    expect(skirtGrassMul(1, RAISE)).toBeCloseTo(1 + RAISE);
    expect(skirtForbMul(1, GAIN)).toBeCloseTo(GAIN);
    expect(skirtSoilDarken(1, 0.25)).toBeCloseTo(0.25);
  });

  it('never goes under the open ground between the two', () => {
    for (const w of [0, 0.25, 0.5, 0.75, 1]) {
      expect(skirtGrassMul(w, RAISE)).toBeGreaterThanOrEqual(1);
      expect(skirtForbMul(w, GAIN)).toBeGreaterThanOrEqual(1);
      expect(skirtSoilDarken(w, 0.25)).toBeGreaterThanOrEqual(0);
    }
  });

  it('is 1 for a composition that asks for nothing', () => {
    expect(skirtGrassMul(1, 0)).toBe(1);
    expect(skirtForbMul(1, 1)).toBe(1);
    expect(skirtSoilDarken(1, 0)).toBe(0);
  });
});
