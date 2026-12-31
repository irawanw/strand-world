/* barkOak.test.ts - the L4 bark row and the baker it drives.
 * Why: the oak's bark is a NUMBER SET now (config/barkOak.ts) fed to a typed-array
 *   generator, so the things that can silently break are the ones a screenshot shows
 *   late: a noise period that stopped being an integer (a seam around the trunk), a
 *   field that stopped being vertical (horizontal bands, the ez-JPEG failure this row
 *   exists to fix), lichen that took over the whole map, or bytes outside the range the
 *   DataTexture expects. Each is a test here, at size 128 (a 1024^2 bake is ~0.8 s in
 *   the worker, and a unit test must not cost that).
 * Not tested: how good it LOOKS - that is `tools/oak_lab_shots.sh <tag> --pair` on the
 *   `bark` and `trunkUp` views, measured by tools/oak_luma.py (trunk mean, G/R). */
import { describe, expect, it } from 'vitest';
import { HERO_V1 } from './hero';
import { OAK_BAKED_BARK } from './barkOak';
import { bakeBarkMaps, barkHeight, lichenAt } from '../render/veg/barkBake';

const SMALL = { ...OAK_BAKED_BARK, size: 128 };

/** Mean absolute neighbour difference along each axis of the height field. Vertical
 * furrows change fast ACROSS themselves and slowly ALONG them, so the horizontal
 * difference must clearly exceed the vertical one. */
function anisotropy(n: number): number {
  let dx = 0, dy = 0;
  const h: number[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h.push(barkHeight((x + 0.5) / n, (y + 0.5) / n, OAK_BAKED_BARK));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    dx += Math.abs(h[i]! - h[y * n + ((x + 1) % n)]!);
    dy += Math.abs(h[i]! - h[((y + 1) % n) * n + x]!);
  }
  return dx / (dy || 1);
}

describe('the lab bark row (OAK1-L4)', () => {
  it('is the only source of numbers, and it is inside the ranges the baker assumes', () => {
    expect(OAK_BAKED_BARK.size).toBe(1024);
    expect(Number.isInteger(OAK_BAKED_BARK.size)).toBe(true);
    // Furrows: stretched vertically, and every period an INTEGER number of cycles.
    expect(OAK_BAKED_BARK.furrow[1]).toBeLessThan(OAK_BAKED_BARK.furrow[0]);
    for (const v of [...OAK_BAKED_BARK.furrow.slice(0, 2), ...OAK_BAKED_BARK.plates.slice(0, 2),
      ...OAK_BAKED_BARK.fine.slice(0, 2), ...OAK_BAKED_BARK.lichen.slice(0, 2)]) {
      expect(Number.isInteger(v)).toBe(true);
    }
    // The WOOD is a neutral grey (the row's comment says why: warm lab sun + the ref
    // G/R 0.82-0.88 do not allow a brown ridge, and an all-green map overshoots). Blue
    // sits under red and green, so it is grey, not foliage.
    const [r, g, b] = OAK_BAKED_BARK.mid;
    expect(g / r).toBeGreaterThan(0.95);
    expect(g / r).toBeLessThan(1.05);
    expect(b).toBeLessThan(r);
    expect(b).toBeLessThan(g);
    expect(OAK_BAKED_BARK.lichenTint[1]).toBeGreaterThan(OAK_BAKED_BARK.lichenTint[0]);
    // The furrows stay the dark term and the floor stays high enough that the measured
    // trunk MEAN (ref1 40, ref9 48) is reachable: a 0.16 floor measured 28.
    expect(OAK_BAKED_BARK.dark[0]).toBeLessThan(r * 0.25);
    // The green belongs to the LICHEN, and it has to be strong enough to read as crusts.
    expect(OAK_BAKED_BARK.lichenTint[1] / OAK_BAKED_BARK.lichenTint[0]).toBeGreaterThan(1.08);
    // Rough bark: crevices rougher than the ridges, and both high.
    expect(OAK_BAKED_BARK.roughFurrow).toBeGreaterThan(OAK_BAKED_BARK.roughRidge);
    expect(OAK_BAKED_BARK.roughRidge).toBeGreaterThan(0.6);
  });

  it('bakes at the tile the game draws at, and moves no shipped bark value', () => {
    // 1.6 is HERO_V1.bark.tile: the lab's own material is set to the row's tile, and
    // the row keeps the shipped number so the bake is judged at the game's scale.
    expect(OAK_BAKED_BARK.tile).toBe(HERO_V1.bark.tile);
    // The shipped hero/grove bark values, pinned so a lab step cannot lean on them.
    expect(HERO_V1.bark.tile).toBe(1.6);
    expect(HERO_V1.bark.normalGain).toBe(1.15);
    expect(HERO_V1.bark.gainEz).toBe(0.7);
    expect(HERO_V1.bark.normalGainEz).toBe(1.4);
  });

  it('tiles with no seam, because every noise period is an integer cycle count', () => {
    for (const v of [0.02, 0.31, 0.5, 0.77, 0.98]) {
      expect(barkHeight(1, v, OAK_BAKED_BARK)).toBeCloseTo(barkHeight(0, v, OAK_BAKED_BARK), 12);
      expect(barkHeight(v, 1, OAK_BAKED_BARK)).toBeCloseTo(barkHeight(v, 0, OAK_BAKED_BARK), 12);
    }
  });

  it('is VERTICAL: the field changes across the furrows, not along them', () => {
    // Every field is stretched 2.75-3.7x vertically; the meander pulls the composite
    // down, so this is the composite's own floor, measured (1.9 at 96 samples).
    expect(anisotropy(96)).toBeGreaterThan(1.6);
  });

  it('covers a patch of the bark with lichen, not the whole trunk', () => {
    // Measured on the field itself (the byte map cannot tell lichen apart now that the
    // wood itself leans green). Patches, not a wash: a threshold of 0.55 on a smooth
    // blob field has to leave most of the bark bare wood.
    let lit = 0, sum = 0, n = 0;
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const v = lichenAt((x + 0.5) / 128, (y + 0.5) / 128, OAK_BAKED_BARK);
        if (v > 0) lit++;
        sum += v;
        n++;
      }
    }
    expect((100 * lit) / n).toBeGreaterThan(5);
    expect((100 * lit) / n).toBeLessThan(45);
    expect(sum / n).toBeLessThan(0.35);
  });

  it('is deterministic and in range, so two bakes are the same bytes', () => {
    const a = bakeBarkMaps(SMALL), b = bakeBarkMaps(SMALL);
    expect(a.albedo).toEqual(b.albedo);
    expect(a.normal).toEqual(b.normal);
    expect(a.rough).toEqual(b.rough);
    expect(a.ao).toEqual(b.ao);
    const n = SMALL.size * SMALL.size;
    expect(a.albedo.length).toBe(n * 4);
    for (let i = 0; i < n; i++) {
      expect(a.albedo[i * 4 + 3]).toBe(255); // alpha: an RGBA8 DataTexture needs it set
      expect(a.normal[i * 4 + 2]!).toBeGreaterThan(127); // every normal points out
      expect(a.rough[i * 4]!).toBeGreaterThan(140);
      expect(a.ao[i * 4]!).toBeGreaterThan(40);
    }
  });
});
