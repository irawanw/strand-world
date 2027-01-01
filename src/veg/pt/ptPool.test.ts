import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VEG_AA_V1 } from '../../config/vegAa';
import { computeMeshRadiusM, PtPool } from './ptPool';

describe('CP12-C on-screen mesh radius', () => {
  it('maps crown pixels to metres at the user viewports (fov 70)', () => {
    expect(computeMeshRadiusM(12, 70, 387, 70, 40, 120)).toBeCloseTo(47.35, 1);
    expect(computeMeshRadiusM(12, 70, 595, 70, 40, 120)).toBeCloseTo(72.79, 1);
  });

  it('clamps to the configured range', () => {
    expect(computeMeshRadiusM(12, 70, 200, 70, 40, 120)).toBe(40);
    expect(computeMeshRadiusM(12, 70, 2000, 70, 40, 120)).toBe(120);
  });
});

describe('CP12-C claim cap', () => {
  const bands = [{ startM: 0.1, endM: 1 }, { startM: 1, endM: 2 }, { startM: 2, endM: 1000 }];

  it('shrinks meshR in hysteresis steps and caps claims', () => {
    const oldCap = VEG_AA_V1.ptClaimCap, oldHyst = VEG_AA_V1.ptClaimHystM;
    VEG_AA_V1.ptClaimCap = 20;
    VEG_AA_V1.ptClaimHystM = 3;
    try {
      const n = 60;
      const sites = new Float32Array(n * 6);
      for (let i = 0; i < n; i++) {
        sites[i * 6] = 5 + 2 * i;
        sites[i * 6 + 1] = 0;
        sites[i * 6 + 2] = 0;
        sites[i * 6 + 3] = 0;
        sites[i * 6 + 4] = 1;
      }
      const near = (_x: number, _z: number, _r: number, out: number[]): void => { for (let i = 0; i < n; i++) out.push(i); };
      const pool = new PtPool(bands, { records: sites, version: 0, near }, [2, 20, 24], 1000, 35, 60);
      const cam = new THREE.Vector3(0, 6, 0); // siteDist = |x| along the row
      expect(pool.refresh(cam)).toBe(true);
      // base 60 -> 28 sites; 3 m steps down to 42 m -> 19 sites
      expect(pool.meshRadiusM).toBeCloseTo(42, 5);
      expect(pool.claimCount).toBe(19);
      // hysteresis: a repeated refresh at the same base stays at 42, not flapping
      pool.setView(bands, 60);
      pool.refresh(cam);
      expect(pool.meshRadiusM).toBeCloseTo(42, 5);
      expect(pool.claimCount).toBeLessThanOrEqual(20);
    } finally {
      VEG_AA_V1.ptClaimCap = oldCap;
      VEG_AA_V1.ptClaimHystM = oldHyst;
    }
  });
});
