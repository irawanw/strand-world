/* noiseTex.test.ts - the far-meadow mottle tile stays tileable, shared, cheap and killable
 * (docs/realism/R2_grass.md RL2.5c-3). The tile is the ONLY thing giving the ground past the
 * blade range its texture, so "it tiles" and "it is the same bytes every boot" are the two
 * properties a future edit can break silently. */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GRASS_STANDIN_LIVE, GRASS_STANDIN_REAL } from '../../config/grass/standIn';
import { TERRAIN_KILLS } from '../../debug/kills';
import { bakeNoisePixels, NOISE_TILE_M, standInNoise } from './noiseTex';

const SIZE = 256;
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const col = (px: Uint8Array, x: number, c: number): number[] =>
  Array.from({ length: SIZE }, (_, y) => px[(y * SIZE + x) * 4 + c] ?? 0);
const chan = (px: Uint8Array, c: number): number[] =>
  Array.from({ length: SIZE * SIZE }, (_, i) => px[i * 4 + c] ?? 0);

describe('the stand-in noise tile (RL2.5c-3)', () => {
  it('is one shared 256x256 RGBA8 tile, wrapped and mipmapped', () => {
    const t = standInNoise();
    expect(standInNoise()).toBe(t); // baked once, shared by every material
    expect(t.image.width).toBe(SIZE);
    expect(t.image.height).toBe(SIZE);
    expect(t.format).toBe(THREE.RGBAFormat);
    expect(t.type).toBe(THREE.UnsignedByteType);
    expect(t.wrapS).toBe(THREE.RepeatWrapping);
    expect(t.wrapT).toBe(THREE.RepeatWrapping);
    expect(t.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(t.generateMipmaps).toBe(true);
    expect(t.colorSpace).toBe(THREE.NoColorSpace);
    expect(t.image.data?.length ?? 0).toBe(SIZE * SIZE * 4);
    // the GLSL mirror of the tile size must not drift from the bake
    expect(read('../../shaders/ground/groundUniforms.glsl')).toContain(
      `const float NOISE_TILE_M = ${String(NOISE_TILE_M)}.0;`);
  });

  it('is deterministic, spans the byte range, and is centred on 0.5', () => {
    const a = bakeNoisePixels();
    expect(a).toEqual(bakeNoisePixels()); // core/rng, never Math.random
    for (let c = 0; c < 4; c++) {
      const v = chan(a, c);
      let sum = 0;
      let lo = 255;
      let hi = 0;
      for (const x of v) {
        sum += x;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      expect(sum / v.length).toBeGreaterThan(90);
      expect(sum / v.length).toBeLessThan(165);
      expect(lo).toBeLessThan(40);
      expect(hi).toBeGreaterThan(215);
    }
  });

  it('tiles: the seam gradient is no worse than an interior gradient', () => {
    const px = bakeNoisePixels();
    const stepGap = (x0: number, x1: number, c: number): number => {
      const a = col(px, x0, c);
      const b = col(px, x1, c);
      return a.reduce((s, v, i) => s + Math.abs(v - (b[i] ?? v)), 0) / a.length;
    };
    for (let c = 0; c < 4; c++) {
      const seam = stepGap(SIZE - 1, 0, c);
      const inside = (stepGap(63, 64, c) + stepGap(127, 128, c) + stepGap(191, 192, c)) / 3;
      expect(seam).toBeLessThan(inside * 2);
    }
  });

  it('bakes at boot speed, once per page', () => {
    const t0 = performance.now();
    bakeNoisePixels();
    expect(performance.now() - t0).toBeLessThan(2000); // 4 fields x 4 octaves x 65 536 texels
  });

  it('reaches the shader through one uniform pair and one kill', () => {
    const floor = read('../../shaders/ground/groundGrassFloor.glsl');
    const uni = read('../../shaders/ground/groundUniforms.glsl');
    expect(uni).toMatch(/uniform sampler2D\s+uNoiseTex;/);
    expect(uni).toMatch(/uniform float\s+uStandInMott;/);
    expect(floor).toContain('#ifndef KILL_MOTT');
    expect(floor).toContain('uStandInMott');
    // three lookups of three DIFFERENT fields, at three scales (the brief's snippet)
    expect(floor.match(/texture\(uNoiseTex/g)?.length).toBeGreaterThanOrEqual(3);
    expect(TERRAIN_KILLS).toContain('MOTT');
    expect(read('../terrain/terrainMaterial.ts')).not.toContain('MOTT:');
  });

  it('ships ON in real but only above 6 m of camera height, so the walking cams still pay +0', () => {
    // Measured 11-11 13:31 (c1 ?real=1, ABAB on the deployed preview, GPU `main`): the three
    // fetches cost +0.278 ms at mott 1, spread 0.206 - over CP2.5c-R's 0.2 ms ceiling, for
    // +2.4 % band mean and +1 % detail on the one band where ground shows past the blades.
    // RL2 FIX.1 (docs/realism/R2_FIX.md step 4) wants that variation at 100 m, where it is
    // the aerial view's only light variation, so real ships 1 - and the shader multiplies
    // the dial by `uAir`, which is 0 below 6 m of ground. The guard is still what makes the
    // eye-level cost +0: a uniform test, coherent across the draw, that stays shut on foot.
    expect(GRASS_STANDIN_REAL.mott).toBe(1);
    expect(GRASS_STANDIN_LIVE.mott).toBe(0);
    const floor = read('../../shaders/ground/groundGrassFloor.glsl');
    expect(floor).toContain('float mottK = uStandInMott;');
    expect(floor).toContain('mottK *= uAir;');
    expect(floor).toContain('if (mottK > 0.0) {');
    const tail = floor.slice(floor.indexOf('if (mottK > 0.0) {'));
    expect(tail.slice(0, 700).match(/texture\(uNoiseTex/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
