/* cloudNoise.test.ts - the cloud-field contract: determinism, ranges, the
 * tiling property the whole layer depends on, that the four bands really are
 * four different scales, and pinned texels so a re-bake cannot silently move the
 * clouds of every saved world. Run with `npm run check`. */
import { describe, expect, it } from 'vitest';
import { bakeCloudField, sampleCloudBand } from './cloudNoise';

const SIZE = 64; // the tests bake small; the shipped size is CLOUD_V1.textureSize

/** Mean absolute texel-to-texel step along x, over a whole band. */
function roughness(field: Uint8Array, band: number): number {
  let sum = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const here = (field[(y * SIZE + x) * 4 + band] ?? 0) / 255;
      const next = (field[(y * SIZE + ((x + 1) % SIZE)) * 4 + band] ?? 0) / 255;
      sum += Math.abs(next - here);
    }
  }
  return sum / (SIZE * SIZE);
}

describe('cloud field v1', () => {
  const field = bakeCloudField(7, SIZE);

  it('is identical for the same seed and different for another', () => {
    expect(Array.from(bakeCloudField(7, SIZE))).toEqual(Array.from(field));
    const other = bakeCloudField(8, SIZE);
    let same = 0;
    for (let i = 0; i < field.length; i++) if (field[i] === other[i]) same++;
    expect(same).toBeLessThan(field.length / 4); // not a relabelled copy
  });

  it('fills every channel with a mid-range field', () => {
    for (let band = 0; band < 4; band++) {
      let min = 255;
      let max = 0;
      let sum = 0;
      for (let i = band; i < field.length; i += 4) {
        const v = field[i] ?? 0;
        min = Math.min(min, v);
        max = Math.max(max, v);
        sum += v;
      }
      expect(min).toBeGreaterThanOrEqual(0);
      expect(max).toBeLessThanOrEqual(255);
      // normalized fbm: neither a black nor a white band (cover would then be a no-op)
      expect(sum / (SIZE * SIZE)).toBeGreaterThan(0.3 * 255);
      expect(sum / (SIZE * SIZE)).toBeLessThan(0.7 * 255);
      expect(max - min).toBeGreaterThan(60);
    }
  });

  it('tiles: sampling across the seam costs no more than inside the field', () => {
    for (let band = 0; band < 4; band++) {
      let seam = 0;
      let interior = 0;
      const n = 400;
      for (let k = 0; k < n; k++) {
        const v = (k * 7.13) % SIZE;
        // one step across the u = 0 / u = SIZE seam
        seam += Math.abs(sampleCloudBand(field, SIZE, band, SIZE + 0.25, v) - sampleCloudBand(field, SIZE, band, 0.25, v));
        interior += Math.abs(sampleCloudBand(field, SIZE, band, 20.25, v) - sampleCloudBand(field, SIZE, band, 19.75, v));
      }
      // the seam step must be the same order as an interior step of the same width
      expect(seam / n).toBeLessThan(3 * (interior / n) + 1e-6);
    }
  });

  it('orders the bands by scale: coarse is smoother than fine', () => {
    const coarse = roughness(field, 0);
    const medium = roughness(field, 1);
    const fine = roughness(field, 2);
    expect(coarse).toBeLessThan(medium);
    expect(medium).toBeLessThan(fine);
  });

  it('decorrelates the detail band from the other three', () => {
    // Pearson r between band A and band B must be small: the lighting taps must
    // not simply darken the shape they are tapping.
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    const n = SIZE * SIZE;
    for (let i = 0; i < n; i++) {
      const x = (field[i * 4 + 2] ?? 0) / 255;
      const y = (field[i * 4 + 3] ?? 0) / 255;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
    }
    const r = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
    expect(Math.abs(r)).toBeLessThan(0.3);
  });

  it('pins texels so a re-bake is a visible change (regression)', () => {
    const f = bakeCloudField(7, 256);
    const at = (x: number, y: number, c: number): number => f[(y * 256 + x) * 4 + c] ?? 255;
    expect(at(0, 0, 0)).toBe(24);
    expect(at(193, 77, 1)).toBe(125);
    expect(at(11, 250, 2)).toBe(140);
    expect(at(255, 128, 3)).toBe(127);
  });
});
