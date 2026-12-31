/* materialArrays.test.ts - the material table and the pack contract.
 * Covers: the config table's invariants (the splat rules and the shader index by
 * layer, so a broken table mis-skins the world silently), checkManifest's
 * rejections, and the tint stand-in. The pack this checkout SHIPS is validated
 * in the browser instead: materialLibrary runs checkManifest on the fetched
 * manifest and reports the outcome as info().mat (see tools/shots.mjs output). */
import { describe, expect, it } from 'vitest';
import { MATERIALS_V1, MAT_LAYER, MATERIAL_PACK_V1 } from '../../config/materials';
import { MATERIAL_SLICE_IDS } from '../../config/materialVariants';
import { arrayBytes, checkManifest, createFallbackArrays, type PackManifest } from './materialArrays';

const good = (): PackManifest => ({
  format: MATERIAL_PACK_V1.format,
  size: 2048,
  srSize: 1024,
  // Rule layers then variant slices, as the packer writes them.
  layers: MATERIAL_SLICE_IDS.map((id, i) => ({
    id,
    asset: MATERIALS_V1[i]?.asset ?? id.slice(2),
    roughness: MATERIALS_V1[i]?.roughness ?? 0.9,
    hasRoughness: true,
    hasAO: true,
    hasHeight: true,
    files: {
      albedo: { bytes: 1, sha256: 'a' },
      detail: { bytes: 1, sha256: 'b' },
      srao: { bytes: 1, sha256: 'c' }
    }
  }))
});

describe('material table', () => {
  it('has one row per id, in layer order, with usable knobs', () => {
    const ids = MATERIALS_V1.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(6); // the plan asks for 6-8 sets
    MATERIALS_V1.forEach((m, i) => {
      expect(MAT_LAYER[m.id]).toBe(i);
      expect(m.tileM).toBeGreaterThan(0);
      expect(m.farScale).toBeGreaterThan(1);
      expect(m.roughness).toBeGreaterThan(0);
      expect(m.roughness).toBeLessThanOrEqual(1);
      expect(m.heightBlend).toBeGreaterThan(0);
      for (const c of m.tint) {
        expect(c).toBeGreaterThan(0);
        // A tint is a multiplier on the scan mean, so it may LIFT a near-black set
        // (dark_rock needs ~4); past 8 the grain clips to white in full sun.
        expect(c).toBeLessThan(8);
      }
      for (const c of m.scanAlbedo) {
        // a measured mean albedo, so it lives in 0..1 linear
        expect(c).toBeGreaterThan(0);
        expect(c).toBeLessThanOrEqual(1);
      }
      const [lo, hi] = m.rule.slopeDeg;
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(90);
      expect(lo).toBeLessThan(hi);
      expect(m.rule.heightM[0]).toBeLessThan(m.rule.heightM[1]);
      expect(m.rule.moisture[0]).toBeLessThan(m.rule.moisture[1]);
      expect(m.rule.moisture[1]).toBeLessThanOrEqual(1);
    });
  });

  it('gives every slope band a winner so no face is left untextured', () => {
    // The steepest band must reach vertical, or a cliff face matches nothing.
    expect(Math.max(...MATERIALS_V1.map((m) => m.rule.slopeDeg[1]))).toBe(90);
    // and something must claim flat ground.
    expect(Math.min(...MATERIALS_V1.map((m) => m.rule.slopeDeg[0]))).toBe(0);
  });
});

describe('checkManifest', () => {
  it('accepts a manifest that matches the table', () => {
    expect(() => checkManifest(good())).not.toThrow();
  });

  it('rejects a stale pack format instead of mis-shading', () => {
    expect(() => checkManifest({ ...good(), format: 'strand-mat-0' })).toThrow(/format/);
  });

  it('rejects a reordered or truncated layer list', () => {
    const swapped = good();
    [swapped.layers[0], swapped.layers[1]] = [swapped.layers[1]!, swapped.layers[0]!];
    expect(() => checkManifest(swapped)).toThrow(/layers/);
    expect(() => checkManifest({ ...good(), layers: good().layers.slice(0, 3) })).toThrow(/layers/);
  });

  it('rejects a nonsense size', () => {
    expect(() => checkManifest({ ...good(), size: 0 })).toThrow(/size/);
    expect(() => checkManifest({ ...good(), size: 3 })).toThrow(/size/);
  });

});

describe('fallback arrays', () => {
  it('binds one layer per material with the table roughness', () => {
    const a = createFallbackArrays('test');
    expect(a.fallback).toBe(true);
    expect(a.reason).toBe('test');
    expect(arrayBytes(a.albedo)).toBeInstanceOf(Uint8Array);
    expect(a.albedo.image.width).toBe(1);
    expect(a.albedo.image.depth).toBe(MATERIALS_V1.length);
    const alb = arrayBytes(a.albedo);
    const det = arrayBytes(a.detail);
    const sr = arrayBytes(a.srao);
    expect(alb.length).toBe(MATERIALS_V1.length * 4);
    MATERIALS_V1.forEach((m, i) => {
      expect(Math.abs(sr[i * 4]! / 255 - m.roughness)).toBeLessThan(0.005);
      expect(sr[i * 4 + 1]).toBe(255); // no occlusion in a flat colour
      expect(det[i * 4]).toBe(128); // flat tangent normal
      expect(det[i * 4 + 2]).toBe(128); // mid height
    });
    const grass = MATERIALS_V1[0]!;
    // the stand-in byte is the standard sRGB transfer of tint x the measured scan
    // mean: the shader decodes RGB on sample, so the pack and the stand-in must
    // agree on the colour space. (A flat tint would clip a lifted row to white.)
    const lin = grass.tint[0]! * grass.scanAlbedo[0]!;
    expect(alb[0]!).toBeCloseTo(255 * (1.055 * Math.pow(lin, 1 / 2.4) - 0.055), 0);
    expect(alb[3]).toBe(255); // alpha pinned, as the packer does
    expect(() => a.dispose()).not.toThrow();
  });
});
