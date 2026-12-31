/* hummock.test.ts - GROUND-V2 B3 REDO: pin the CPU twin of the scanned hummock field. */
import { describe, expect, it } from 'vitest';
import { GROUND_BUMP_V1 } from '../config/terrain';
import { MATERIALS_V1 } from '../config/materials';
import { hummockAtCpu, hummockSampleCpu, hummockWeightedCpu } from './hummock';

describe('hummock CPU twin', () => {
  it('samples a finite [0,1] height with wrap at the 5 m period', () => {
    for (let i = 0; i < MATERIALS_V1.length; i++) {
      const pts: [number, number][] = [[0, 0], [-1868.9, -3855.6], [12.3, -7.7], [1000, 2000]];
    for (const [x, z] of pts) {
        const h = hummockSampleCpu(x, z, i);
        expect(Number.isFinite(h)).toBe(true);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThanOrEqual(1);
      }
    }
    expect(hummockSampleCpu(0, 0, 0)).toBeCloseTo(hummockSampleCpu(GROUND_BUMP_V1.periodM, 0, 0), 6);
  });

  it('returns a signed metre displacement within the layer amplitude', () => {
    const maxAmp = Math.max(...MATERIALS_V1.map((m) => m.dispAmpM));
    const pts: [number, number][] = [[0, 0], [-1800.5, -4040.6], [-1868.9, -3855.6]];
    for (const [x, z] of pts) {
      expect(Math.abs(hummockAtCpu(x, z, 0))).toBeLessThanOrEqual(maxAmp * 0.5 + 1e-6);
      const w = hummockWeightedCpu(x, z, [{ layer: 0, weight: 1 }]);
      expect(Number.isFinite(w)).toBe(true);
      expect(Math.abs(w)).toBeLessThanOrEqual(maxAmp * 0.5 + 1e-6);
    }
  });
});
