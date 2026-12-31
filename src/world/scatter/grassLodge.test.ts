/* grassLodge.test.ts - the CPU twin of the R2 blade-shape group (REAL_GRASS_SHAPE).
 * Purpose: `bladeOf` (world/scatter/grassBlade.ts) must hand out the same length the
 * shader draws, because the census and the cull count blades through this function and
 * the picture is drawn by the shader. Two terms are pinned:
 *   CP2.1 the lodged share (`shaders/grass/bladeHeight.glsl bladeFinalHeight`, the .y
 *         draw of `grassHash(ix, iz, slot, 21)`) lengthens a blade by `lodgeLenK`;
 *   CP2.2 the length spread - real mode uses `shape.lenSpreadExp` INSTEAD of the kind's
 *         `heightExp`, for the blade kind and its near lattice only (turf and moss keep
 *         their own exponent on both sides of the pair).
 * Inputs: a fixed patch index and 4000/2000 slots, run unarmed (live) and armed.
 * Outputs: the pinned relationship, never a snapshot of numbers.
 * Invariants: UNARMED the twin is a no-op (that is what keeps the identity pins in
 * grass.test.ts true for the shipped page); ARMED the exponent lifts every blade and
 * the lodge factor multiplies exactly its share on top of it. Lives in its own file
 * because grass.test.ts' describe block is at the 200-line test-function cap.
 * How to change safely: the salt and the component must match the shader; change one
 * and the share assertion (not just a comment) fails.
 * RP1 (planner RP1 brief): SHAPE is in REAL_DEFAULT_KILLS, so a plain `?real=1` page runs
 * the real=0 dimensions; these tests guard the RL2.x plate, one URL away at `?rkdef=0`. */
import { describe, expect, it, vi } from 'vitest';
import { REAL_V1, armReal } from '../../config/realism';
import { GRASS_V1 } from '../../config/grass';
import { lerp } from '../../core/math';
import { grassHash } from './grassField';
import { bladeOf, type GrassBlade } from './grass';

const newBlade = (): GrassBlade => ({
  x: 0,
  z: 0,
  heightM: 0,
  widthM: 0,
  yaw: 0,
  phase: 0,
  curl: 0,
  thin: 0,
  dry: 0,
  dens: 0,
  tussock: false,
  masked: false,
  fieldD: 1
});

/** What changing ONLY the exponent does to one blade. `bladeOf` mixes the hash into
 * `heightMinM..heightMaxM` and multiplies field/clump noise in afterwards; the noise
 * is exponent-independent so it cancels, but the mix's floor does NOT - the ratio of
 * the two MIXED values is what the twin owes us, not the ratio of the two powers.
 * The .z draw of salt 1 is the height hash. */
const expRatio = (kind: typeof GRASS_V1.grass, fromExp: number, toExp: number, slot: number): number => {
  const h = grassHash(2, -5, slot, 1)[2]!;
  return (
    lerp(kind.heightMinM, kind.heightMaxM, h ** toExp) /
    lerp(kind.heightMinM, kind.heightMaxM, h ** fromExp)
  );
};

describe('CP2.1 lodged blades', () => {
  it('lengthens exactly the lodged share, and only when the real mode is armed', () => {
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    const slots = 4000;
    const live: number[] = [];
    const real: number[] = [];
    for (let slot = 0; slot < slots; slot++) {
      live.push(bladeOf(2, -5, slot, kind, pm, newBlade()).heightM);
    }
    vi.stubGlobal('window', { location: { search: '?rkdef=0' } }); // the RL2.x plate (RP1)
    armReal(true);
    for (let slot = 0; slot < slots; slot++) {
      real.push(bladeOf(2, -5, slot, kind, pm, newBlade()).heightM);
    }
    armReal(false);
    vi.unstubAllGlobals();
    const shape = REAL_V1.grass.shape;
    /* CP2.2 moved the whole population (the exponent), so the lodge share is measured
     * as the EXCESS over the armed exponent's own ratio, never against the live blade. */
    const spread = (slot: number): number =>
      expRatio(kind, kind.heightExp, shape.lenSpreadExp, slot);
    expect(real.filter((h, i) => h < live[i]! * spread(i) - 1e-9)).toEqual([]);
    const lodged = real.filter((h, i) => h > live[i]! * spread(i) + 1e-9);
    expect(lodged.length).toBeGreaterThan(0);
    expect(Math.abs(lodged.length / slots - shape.lodgeShare)).toBeLessThan(0.05);
    real.forEach((h, i) => {
      const base = live[i]! * spread(i);
      expect(Math.min(Math.abs(h - base), Math.abs(h - base * shape.lodgeLenK))).toBeLessThan(1e-9);
    });
  });

  it('is a no-op for the shipped page', () => {
    // the pin the rest of the suite relies on: live never reads the shape group
    armReal(false);
    const a = bladeOf(2, -5, 777, GRASS_V1.grass, GRASS_V1.patchM, newBlade()).heightM;
    expect(a).toBeGreaterThan(0);
    expect(REAL_V1.grass.shape.lodgeLenK).toBeGreaterThan(1);
    expect(bladeOf(2, -5, 777, GRASS_V1.grass, GRASS_V1.patchM, newBlade()).heightM).toBe(a);
  });
});

describe('CP2.2 length spread', () => {
  it('spreads the blade kind with the shape group and leaves turf and moss alone', () => {
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    const shape = REAL_V1.grass.shape;
    const slots = 2000;
    // a lower exponent = more long blades, which is the whole point of the knob
    expect(shape.lenSpreadExp).toBeLessThan(kind.heightExp);
    const live: number[] = [];
    for (let slot = 0; slot < slots; slot++) {
      live.push(bladeOf(2, -5, slot, kind, pm, newBlade()).heightM);
    }
    const turfLive = bladeOf(2, -5, 9, GRASS_V1.turf, pm, newBlade()).heightM;
    const mossLive = bladeOf(2, -5, 9, GRASS_V1.moss, pm, newBlade()).heightM;
    vi.stubGlobal('window', { location: { search: '?rkdef=0' } }); // the RL2.x plate (RP1)
    armReal(true);
    const real: number[] = [];
    for (let slot = 0; slot < slots; slot++) {
      real.push(bladeOf(2, -5, slot, kind, pm, newBlade()).heightM);
    }
    const turfReal = bladeOf(2, -5, 9, GRASS_V1.turf, pm, newBlade()).heightM;
    const mossReal = bladeOf(2, -5, 9, GRASS_V1.moss, pm, newBlade()).heightM;
    armReal(false);
    vi.unstubAllGlobals();
    // the population lifts: the median of the armed field is above the unarmed one
    const sorted = [...real].sort((a, b) => a - b);
    const sortedLive = [...live].sort((a, b) => a - b);
    expect(sorted[slots >> 1]!).toBeGreaterThan(sortedLive[slots >> 1]!);
    // and every armed blade is the live blade re-exponentiated, times the lodge
    // factor on its share only - nothing else may touch the length
    real.forEach((h, i) => {
      const base = live[i]! * expRatio(kind, kind.heightExp, shape.lenSpreadExp, i);
      expect(Math.min(Math.abs(h - base), Math.abs(h - base * shape.lodgeLenK))).toBeLessThan(1e-9);
    });
    expect(turfReal).toBe(turfLive);
    expect(mossReal).toBe(mossLive);
  });
});
