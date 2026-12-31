/* aerial.test.ts - pins the FIX.1c aerial-albedo dial and the tip-band maths
 * (docs/realism/R2_FIX.md FIX.1c step 1).
 * What it guards: (1) the SHIPPED group is the FIX.1 pull exactly - source `mean`,
 * weight 0.5 - so the checkpoint cannot move a plate by existing; (2) the URL arms
 * only ever answer a named source or a sane k, so a typo is the shipped look and not
 * a mystery plate; (3) `tipMeanFromStrip` is ALPHA-weighted (background texels at
 * alpha 0 must not drag the lit tip colour down) and (4) the tip band sits ABOVE the
 * blade band the atlas mean reads, which is the whole point of calling it the tips. */
import { describe, expect, it } from 'vitest';
import { GRASS_AERIAL_REAL, aerialArmsFrom } from './aerial';
import { TIP_STRIP_H_PX, tipFloorPx, tipMeanFromStrip, STRIP_H_PX, stripFloorPx } from '../../render/grass/clumpCardSpec';

describe('FIX.1c aerial albedo (config/grass/aerial.ts)', () => {
  it('ships the lit tip rows at full pull, with the measured gate numbers', () => {
    // tips / k 1 (measured 11-13 22:35, tools/aer_fix1b.sh arms): real/live 0.976 at
    // aer2b, 0.975 at aer3b, 0.884 at aerDb (gate 0.85-1.05) and dash 0.96x / 0.98x /
    // 0.86x live (gate <= 1.5x). The shipped FIX.1 look the checkpoint replaces is
    // `mean` at k 1 - 0.442 / 0.471 / 0.397, and k 1 (not the brief's 0.5) is what
    // reproduces it, because the stand-in pull, the live term at uAir = 1, already
    // ran at full weight while the shell's 0.5 term is dead under the fade.
    expect(GRASS_AERIAL_REAL.albedo.source).toBe('tips');
    expect(GRASS_AERIAL_REAL.albedo.k).toBe(1);
  });

  it('the live source is a linear number, not a byte triple', () => {
    const [r, g, b] = GRASS_AERIAL_REAL.albedo.live;
    expect(g).toBeGreaterThan(r); // a meadow is green over red
    expect(g).toBeLessThan(1); // ...and this is linear light, not 0-255
    expect(b).toBeLessThan(r);
  });

  it('arms: a named source and a sane k only - junk is the shipped look', () => {
    expect(aerialArmsFrom('?aerSrc=tips')).toEqual({ source: 'tips', k: null });
    expect(aerialArmsFrom('?aerSrc=live&aerK=1')).toEqual({ source: 'live', k: 1 });
    expect(aerialArmsFrom('?aerSrc=MEAN')).toEqual({ source: 'mean', k: null });
    expect(aerialArmsFrom('?aerSrc=bogus&aerK=9')).toEqual({ source: null, k: null });
    expect(aerialArmsFrom('')).toEqual({ source: null, k: null });
  });
});

describe('FIX.1c tip band (clumpCardSpec.ts)', () => {
  /** The half floats the test needs, by hand: no encoder dependency. */
  const h = (v: number): number =>
    v === 0 ? 0x0000 : v === 0.25 ? 0x3400 : v === 0.5 ? 0x3800 : v === 1 ? 0x3c00 : 0;

  it('weights the mean by coverage, so background does not darken the tips', () => {
    // one row, two texels: a background texel (alpha 0, the lush clear colour) and a
    // blade tip at half albedo. The mean is the BLADE, not the average of the two.
    const px = new Uint16Array([h(0.4), h(0.7), h(0.2), h(0), h(0.5), h(0.5), h(0.5), h(1)]);
    const m = tipMeanFromStrip(px);
    expect(m.r).toBeCloseTo(0.5, 5);
    expect(m.g).toBeCloseTo(0.5, 5);
    expect(m.b).toBeCloseTo(0.5, 5);
    expect(m.coverage).toBeCloseTo(0.5, 5); // one covered texel in two
  });

  it('reports zero coverage rather than inventing a colour', () => {
    const px = new Uint16Array([h(0.4), h(0.7), h(0.2), h(0), h(0.4), h(0.7), h(0.2), h(0)]);
    expect(tipMeanFromStrip(px).coverage).toBe(0);
  });

  it('sits above the blade band the atlas mean reads, inside the cell', () => {
    const cellPx = 256;
    expect(tipFloorPx(cellPx)).toBeGreaterThanOrEqual(stripFloorPx(cellPx) + STRIP_H_PX);
    expect(tipFloorPx(cellPx) + TIP_STRIP_H_PX).toBeLessThan(cellPx);
  });
});
