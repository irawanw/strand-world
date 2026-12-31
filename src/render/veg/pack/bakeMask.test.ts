/* bakeMask.test.ts - P3b: deterministic 1 m ground mask with the four channel contracts. */
import { describe, expect, it } from 'vitest';
import { bakeMask, maskHash, MASK_N } from './bakeMask';
import { placeSquare } from './placeSquare';
import { WORLD_POC } from '../../../config/worldPoc';

const heightAt = (x: number, z: number): number => 2 + (x - WORLD_POC.x0) * 0.002 + (z - WORLD_POC.z0) * 0.001;

describe('ground mask', () => {
  const placement = placeSquare({ seed: 7, heightAt });

  it('is 1024² RGBA8 and deterministic', () => {
    const a = bakeMask({ placement, heightAt });
    const b = bakeMask({ placement, heightAt });
    expect(a.length).toBe(MASK_N * MASK_N * 4);
    expect(maskHash(a)).toBe(maskHash(b));
    expect(maskHash(a)).toBe(maskHash(a));
  });

  it('has non-trivial cover and understory channels', () => {
    const m = bakeMask({ placement, heightAt });
    let cover = 0, under = 0;
    for (let i = 0; i < MASK_N * MASK_N; i++) {
      if (m[i * 4]! > 0) cover++;
      if (m[i * 4 + 3]! > 0) under++;
    }
    expect(cover).toBeGreaterThan(1000);
    expect(under).toBeGreaterThan(1000);
  });
});
