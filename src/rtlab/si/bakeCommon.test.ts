/* bakeCommon.test.ts - X8 step 2: the shared bake knobs and the SI vis port stay in step. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAKE, bakeResFor, boxWithTlas } from './bakeCommon';

describe('shared SI bake knobs', () => {
  it('clamps a 25 m forest oak to the 448-px / 5376-px runtime grid', () => {
    // 12 m radius, 25 m tall forest oak (X6): res is capped at 448, so one bake fills one layer.
    expect(bakeResFor(15, 25)).toBe(BAKE.maxRes);
    expect(BAKE.grid * BAKE.maxRes).toBe(5376);
  });

  it('concatenates BLAS and TLAS boxes without aliasing either source', () => {
    const boxes = new Float32Array([1, 2, 3, 4]), tlas = new Float32Array([5, 6, 7, 8]);
    const merged = boxWithTlas({ boxes, tlasBoxes: tlas });
    expect(Array.from(merged)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(boxes[0]).toBe(1); // a copy, not a view
  });
});

describe('bake.wgsl visibility output (1:1 from SI bake.rgen binding 10)', () => {
  const wgsl = readFileSync(new URL('../shaders/si/bake.wgsl', import.meta.url), 'utf8');
  it('writes all three scratch layers into one buffer (10-storage-buffer cap)', () => {
    expect(wgsl).toContain('@binding(0) var<storage, read_write> img: array<vec4f>');
    expect(wgsl).toContain('img[2u * layerN + texel] = vec4f(1.0, 0.5, 0.5, 0.5)');
    expect(wgsl).toContain('img[2u * layerN + texel] = vec4f(vaSum * inv');
  });
  it('keeps bake.rgen a/b visibility maths', () => {
    expect(wgsl).toContain('vaSum = vaSum + va * invV');
    expect(wgsl).toContain('vbSum = vbSum + vb * (3.0 * invV)');
    expect(wgsl).toContain('clamp(vbSum * inv / 3.0 + vec3f(0.5)');
    expect(wgsl).toContain('traceShadow(p + ng * side * 0.003, dir, 2.2 * R)');
  });
});

describe('I0 ND depth encoding (impostor.wgsl decodes z = b*2-1)', () => {
  const pack = readFileSync(new URL('./bakeAtlases.ts', import.meta.url), 'utf8');
  it('stores depth*0.5+0.5 into ND.b, leaving oct normal xy and coverage untouched', () => {
    expect(pack).toContain('vec4f(nd.x, nd.y, nd.z * 0.5 + 0.5, nd.w)');
  });
});
