/* buildData.test.ts - OAK4 Step B1: proves the data stage is three-free (this file runs in the
 * Node vitest env, no DOM) and pins a golden checksum so any silent data-stage retune fails until
 * BUILD_VERSION is bumped (playbook step B, T: cache invalidation). */
import { describe, expect, it } from 'vitest';
import { buildTreeData, packLeaves, unpackLeaves, LEAF_STRIDE, BUILD_VERSION } from './buildData';
import type { TreeData } from './buildData';
import { OAK_SIZES, defaultProfile } from '../../config/trees/profile';
import type { LeafInstance } from '../veg/tree/leaves';

/** FNV-1a over a few structural numbers + the first/last leaves: enough to catch any change in
 *  growth, chains, wind or placement without hashing megabytes in a unit test. */
function checksum(d: TreeData): string {
  let h = 0x811c9dc5;
  const mix = (n: number): void => {
    const x = Math.trunc(n * 4096) | 0;
    h = Math.imul(h ^ (x & 0xff), 0x01000193);
    h = Math.imul(h ^ ((x >>> 8) & 0xff), 0x01000193);
    h = Math.imul(h ^ ((x >>> 16) & 0xff), 0x01000193);
    h = Math.imul(h ^ ((x >>> 24) & 0xff), 0x01000193);
  };
  mix(d.sc.count); mix(d.leafCount); mix(d.wind.count);
  mix(d.sc.pos[0] ?? 0); mix(d.sc.pos[d.sc.pos.length - 1] ?? 0);
  mix(d.wind.rest[0] ?? 0); mix(d.wind.rest[d.wind.rest.length - 1] ?? 0);
  for (let i = 0; i < Math.min(3, d.leafCount); i++) for (let k = 0; k < 3; k++) mix(d.leaves[i * LEAF_STRIDE + k] ?? 0);
  for (let i = Math.max(0, d.leafCount - 3); i < d.leafCount; i++) for (let k = 0; k < 3; k++) mix(d.leaves[i * LEAF_STRIDE + k] ?? 0);
  return (h >>> 0).toString(16);
}

const fake = (i: number): LeafInstance => ({
  p: [i, i + 1, i + 2], clump: [i * 2, i * 2 + 1, i * 2 + 2],
  rank: i / 4, turnRank: (i + 1) / 4, densityRank: (i + 2) / 4, birth: (i + 3) / 8,
  axis: [1, 0, 0], face: [0, 1, 0], u: [0, 0, 1],
  metamer: i * 4, shoot: i * 2, size: 0.25 + i, light: 0.5 + i / 4,
});

describe('OAK4 Step B data stage', () => {
  it('pack/unpack is lossless for every LeafInstance field', () => {
    const items = [fake(0), fake(1), fake(7)];
    const packed = packLeaves(items);
    expect(packed.length).toBe(items.length * LEAF_STRIDE);
    const back = unpackLeaves(packed);
    expect(back).toEqual(items);
  });

  it('builds a deterministic, transferable bundle in Node (no three.js / DOM)', () => {
    const p = { ...defaultProfile(), heightM: OAK_SIZES.small, seed: 1 };
    const a = buildTreeData(p, 1, 4);
    const b = buildTreeData(p, 1, 4);
    expect(checksum(a)).toBe(checksum(b));
    expect(a.leafCount).toBeGreaterThan(0);
    expect(a.sc.count).toBeGreaterThan(0);
    expect(a.wind.count).toBeGreaterThan(0);
    expect(a.key.endsWith(`|1|${BUILD_VERSION}`)).toBe(true);
    // every transferable is a plain ArrayBuffer, not a SharedArrayBuffer (T: worker transfer)
    for (const buf of [
      a.sc.pos.buffer, a.sc.parent.buffer, a.wind.nodeAxis.buffer, a.wind.rest.buffer, a.leaves.buffer,
    ]) expect(buf instanceof ArrayBuffer).toBe(true);
  });

  it('golden checksum pins the data stage (bump BUILD_VERSION + this value on any retune)', () => {
    const p = { ...defaultProfile(), heightM: OAK_SIZES.small, seed: 1 };
    expect(checksum(buildTreeData(p, 1, 4))).toBe('1d0506d7');
  });
});
