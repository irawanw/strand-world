/**
 * fields.test.ts - the moisture and forest-density fields: the range and
 * determinism every consumer (splat, PV scatter, the biome map) assumes, the
 * habitability cuts that keep leaf litter off a beach, above the treeline and on
 * a cliff, the rain-shadow direction, and the smoothness the splat needs so a
 * walk across a wet/dry boundary is a ramp and not a seam.
 * How to change safely: PV1/PV5 scatter trees from `forestAt` - if you change its
 * shape, re-run the scatter tests too once they exist. */

import { describe, expect, it } from 'vitest';
import { SPLAT_V1 } from '../../config/splat';
import { HeightV1, type HeightField } from '../height/height';
import { MaterialFields } from './fields';
import { slopeDegAt } from './splat';

const height = new HeightV1(7);
const fields = new MaterialFields(7, height);
/** A flat world of height `m`: both the full field and its macro term are that
 * constant, so only the noise varies (MacroRelief reads the macro term and finds
 * no landform). */
function flatField(m: number): Pick<HeightField, 'heightAt' | 'macroAt'> {
  return { heightAt: () => m, macroAt: () => m };
}
function flat(m: number): MaterialFields {
  return new MaterialFields(7, flatField(m));
}

describe('moisture field', () => {
  it('stays in [0,1] over the world', () => {
    for (let i = 0; i < 4000; i++) {
      const m = fields.moistureAt(-7000 + i * 3.7, -7000 + ((i * 617) % 14000));
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThanOrEqual(1);
    }
  });

  it('is the same number for the same seed and point, twice over', () => {
    const a = new MaterialFields(7, height);
    const b = new MaterialFields(7, height);
    expect(a.moistureAt(1234, -5678)).toBe(b.moistureAt(1234, -5678));
    expect(a.moistureAt(1234, -5678)).toBe(fields.moistureAt(1234, -5678));
  });

  it('moves with the seed', () => {
    const other = new MaterialFields(4242, height);
    let differs = 0;
    for (let i = 0; i < 200; i++) {
      if (fields.moistureAt(i * 91, -i * 37) !== other.moistureAt(i * 91, -i * 37)) differs++;
    }
    expect(differs).toBeGreaterThan(150);
  });

  it('gets drier with height at the same x,z', () => {
    // The rate is exact until the field bottoms out at 0, so measure it where it
    // cannot clamp: 400 m of rain shadow is 0.14 moisture units, and a point that
    // starts below that only affects the average a little. Averaged over a grid,
    // the noise term cancels and the linear profile is what is left.
    const drop = (SPLAT_V1.fields.moistureDryPerKm * 400) / 1000;
    let sum = 0;
    const n = 2000;
    for (let i = 0; i < n; i++) {
      const x = -6000 + (i % 50) * 240;
      const z = -6000 + Math.floor(i / 50) * 240;
      sum += flat(0).vegMoistureAt(x, z) - flat(400).vegMoistureAt(x, z);
    }
    // the climate field (vegMoistureAt): the ground field mixes it with the dry
    // patches at (1 - dryPatchAmp), so its height rate is that much smaller
    expect(sum / n).toBeCloseTo(drop, 2);
    // And it does bottom out: a plateau high enough to throw all its weather is
    // dry, not negative, or the splat would see moisture outside its domain.
    expect(flat(4000).vegMoistureAt(500, 900)).toBe(0);
    const g = flat(4000).moistureAt(500, 900);
    expect(g).toBeGreaterThanOrEqual(0);
    expect(g).toBeLessThanOrEqual(SPLAT_V1.fields.dryPatchAmp + SPLAT_V1.fields.drainageWet);
  });

  it('varies smoothly enough that the splat never sees a step', () => {
    // 1 m steps along a line: the finest moisture octave is ~wavelength/8, so a
    // metre cannot move much. A jump here would draw a hard wet/dry line.
    let worst = 0;
    let prev = fields.vegMoistureAt(-3000, 1200);
    for (let x = -2999; x <= -1000; x++) {
      const now = fields.vegMoistureAt(x, 1200);
      worst = Math.max(worst, Math.abs(now - prev));
      prev = now;
    }
    expect(worst).toBeLessThan(0.01);
  });

  it('keeps the ground field a gradient, not a step, across a drainage line', () => {
    // the ground field adds the drainage strip (16 m texels, bilinear, one blur
    // pass): a full line is drainageWet over ~1-2 texels, ~0.02 a metre at worst.
    // Still a ramp the splat's soft bands spread over tens of metres, never a line.
    let worst = 0;
    let prev = fields.moistureAt(-3000, 1200);
    for (let x = -2999; x <= -1000; x++) {
      const now = fields.moistureAt(x, 1200);
      worst = Math.max(worst, Math.abs(now - prev));
      prev = now;
    }
    expect(worst).toBeLessThan(0.025);
  });

  it('puts the wet where the land is a basin', () => {
    // The relief term has to actually move the field, or the wet pattern is only the
    // weather noise: over real terrain, ground that sinks below its surroundings reads
    // measurably wetter than ground that stands above them. Measured separation on
    // seed 7 is 0.62 of the range; drop the term and the two groups differ only by the
    // rain shadow, which is a function of height, not of shape.
    const basins: number[] = [];
    const crests: number[] = [];
    for (let j = 0; j < 60; j++) {
      for (let i = 0; i < 60; i++) {
        const x = -4800 + i * 160;
        const z = -4800 + j * 160;
        const r = fields.reliefM(x, z);
        const m = fields.moistureAt(x, z);
        if (r < -8 && basins.length < 400) basins.push(m);
        else if (r > 8 && crests.length < 400) crests.push(m);
      }
    }
    expect(basins.length).toBeGreaterThan(300);
    expect(crests.length).toBeGreaterThan(300);
    const mean = (a: number[]) => a.reduce((p, c) => p + c, 0) / a.length;
    expect(mean(basins) - mean(crests)).toBeGreaterThan(0.4);
  });

  it('reads landforms, not the detail of the height field', () => {
    // The regression pin. A stride of 3.9 m must not fall into or climb out of a
    // basin: the relief is measured on the band-limited surface (materials/relief.ts),
    // so this line moves 2.1 m at worst. The measurement this replaced - the ring on
    // the RAW height field - swung 21.9 m over the same stride, because every 1-3 m
    // detail ripple looked like a basin, and that drew a wet/dry contour along the
    // terrain's own noise at walking height.
    let worst = 0;
    for (let i = 0; i < 900; i++) {
      const x = -5000 + i * 11.3;
      const z = 900 + i * 7.7;
      worst = Math.max(worst, Math.abs(fields.reliefM(x + 3.9, z) - fields.reliefM(x, z)));
    }
    expect(worst).toBeLessThan(8);
  });
});

describe('forest density field', () => {
  it('stays in [0,1]', () => {
    for (let i = 0; i < 4000; i++) {
      const f = fields.forestAt(-7000 + i * 3.7, -7000 + ((i * 617) % 14000), 8);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
    }
  });

  it('grows nothing above the treeline, on the beach, or on a steep flank', () => {
    expect(new MaterialFields(7, flatField(1400)).forestAt(321, 654, 5)).toBe(0);
    expect(new MaterialFields(7, flatField(1)).forestAt(321, 654, 5)).toBe(0);
    expect(new MaterialFields(7, flatField(300)).forestAt(321, 654, 60)).toBe(0);
    // ...and over a real walk of the real world, a forest happens: a 250 m grid
    // across 12 km of seed 7 (inside the 16 km world, so the height field is the
    // one the game uses). A density field that never opens its canopy would leave
    // the whole planet grass, and PV1 would have nothing to scatter.
    let any = 0;
    let wooded = 0;
    for (let i = 0; i < 2400; i++) {
      const x = -6000 + (i % 60) * 200;
      const z = -6000 + Math.floor(i / 60) * 200;
      const d = fields.forestAt(x, z, 6);
      any = Math.max(any, d);
      if (d > 0.3) wooded++;
    }
    expect(any).toBeGreaterThan(0.5);
    expect(wooded).toBeGreaterThan(60); // a few percent of the world is canopy
  });

  it('fades out across the treeline instead of stopping at it', () => {
    const f = SPLAT_V1.fields;
    const below = new MaterialFields(7, flatField(f.forestTopM - 150)).forestAt(11, 12, 4);
    const mid = new MaterialFields(7, flatField(f.forestTopM - 75)).forestAt(11, 12, 4);
    const above = new MaterialFields(7, flatField(f.forestTopM + 10)).forestAt(11, 12, 4);
    expect(below).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(above);
    expect(above).toBe(0);
  });

  it('agrees with the terrain it is sampled on', () => {
    // Where the real field is steep, the density must already be zero: PV cannot
    // plant a tree on a cliff and cannot call it leaf litter.
    let checked = 0;
    for (let i = 0; i < 4000 && checked < 50; i++) {
      const x = -6000 + i * 11.3;
      const z = 4000 - ((i * 331) % 12000);
      const slope = slopeDegAt(height, x, z, SPLAT_V1.sampleStepM);
      if (slope > SPLAT_V1.fields.forestSlopeCutDeg + 14) {
        expect(fields.forestAt(x, z, slope)).toBe(0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
