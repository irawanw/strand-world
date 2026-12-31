/* profile.test.ts - OAK3-N4 pins: the season calendar interpolates continuously across the
 * new year, a zero-leaf key really bares the crown, and profiles scale lengths/density without
 * touching the species row. Pure data tests, no browser. */
import { describe, expect, it } from 'vitest';
import { OAK_PHENOLOGY, phenologyAt } from './phenology';
import { OAK_SIZES, growTree, profileFromQuery, profileHash } from './profile';
import { SOTM_ROW_V1 } from './heroRow';

describe('OAK3-N4 seasons', () => {
  it('lands exactly on each keyframe', () => {
    for (const k of OAK_PHENOLOGY.keys) {
      const s = phenologyAt(OAK_PHENOLOGY, k.doy);
      expect(s.leafFrac).toBeCloseTo(k.leafFrac, 5);
      expect(s.sizeFrac).toBeCloseTo(k.sizeFrac, 5);
      expect(s.turnFrac).toBeCloseTo(k.turnFrac, 5);
    }
  });

  it('wraps over the new year continuously', () => {
    const end = phenologyAt(OAK_PHENOLOGY, 364.9);
    const start = phenologyAt(OAK_PHENOLOGY, 0.1);
    expect(Math.abs(end.leafFrac - start.leafFrac)).toBeLessThan(0.05);
    expect(phenologyAt(OAK_PHENOLOGY, 365)).toEqual(phenologyAt(OAK_PHENOLOGY, 0));
  });

  it('a zero-leaf key bares the crown and season aliases resolve', () => {
    const bare = { keys: [{ ...OAK_PHENOLOGY.keys[0]!, leafFrac: 0 }], marcescence: 0 };
    expect(phenologyAt(bare, 20).leafFrac).toBe(0);
    expect(profileFromQuery(new URLSearchParams('season=autumn')).doy).toBe(290);
    expect(profileFromQuery(new URLSearchParams('doy=42')).doy).toBe(42);
  });
});

describe('OAK3-N4 profiles', () => {
  it('scales the envelope and surface with size but NOT the shoot length', () => {
    const big = growTree({ kind: 'broadleaf', heightM: OAK_SIZES.veryBig, leafDensity: 1, leafVariant: 'normal', seed: 1, doy: 200 });
    expect(big.envelope.heightM).toBe(SOTM_ROW_V1.envelope.heightM); // grow at reference size
    // N11: an oak shoot is a species constant - a big tree is older, not stretched.
    expect(big.internodeM).toEqual(SOTM_ROW_V1.internodeM);
    // N11c: the reference architecture is grown ONCE at its own marker density (fast), then
    // scaled; extra tips come from the post-scale outer-shell fill, not from s^2 markers.
    expect(big.markersFull).toBe(SOTM_ROW_V1.markersFull);
    expect(big.fillYears).toBe(7); // calibrated to ~1.4x tips per fill year
    // N11c: one accepted 40-year architecture, geometrically scaled - no 100-year shrub.
    expect(big.years).toBe(SOTM_ROW_V1.years);
    expect(big.scaleSkeleton).toBeCloseTo(25 / 12, 6);
    expect(big.voxelM).toBe(SOTM_ROW_V1.voxelM); // exact reference tree, then scaled
    const small = growTree({ kind: 'broadleaf', heightM: OAK_SIZES.small, leafDensity: 1, leafVariant: 'normal', seed: 1, doy: 200 });
    expect(small.envelope.heightM).toBe(SOTM_ROW_V1.envelope.heightM);
    expect(small.internodeM).toEqual(SOTM_ROW_V1.internodeM);
  });

  it('N11: density drives leaves per rosette, rosette spacing and leaf-bearing years', () => {
    const at = (d: number) => growTree({ kind: 'broadleaf', heightM: 12, leafDensity: d, leafVariant: 'normal', seed: 1, doy: 200 });
    const a = at(0.3), b = at(1), c = at(1.5), e = at(2);
    for (const r of [a, b, c, e]) {
      expect(r.leaf.rosette).toBeDefined();
      expect(r.leaf.rosette!.leaves[1]).toBeLessThanOrEqual(r.leaf.rosetteLeafCap ?? 12);
    }
    expect(a.leaf.rosette!.leaves[1]!).toBeLessThan(b.leaf.rosette!.leaves[1]!);
    expect(b.leaf.rosette!.leaves[1]!).toBeLessThanOrEqual(c.leaf.rosette!.leaves[1]!);
    expect(e.leaf.rosette!.leaves[1]!).toBeGreaterThanOrEqual(c.leaf.rosette!.leaves[1]!); // caps at 12
    expect(a.leaf.rosetteSpacingM!).toBeGreaterThan(b.leaf.rosetteSpacingM!);
    expect(b.leaf.rosetteSpacingM!).toBeGreaterThan(c.leaf.rosetteSpacingM!);
    expect(a.leaf.lastYears!).toBeLessThan(b.leaf.lastYears!);
    expect(e.leaf.lastYears!).toBeGreaterThan(b.leaf.lastYears!);
  });

  it('profile hash is stable and the derived row is cached by it', () => {
    const p = profileFromQuery(new URLSearchParams('season=spring&size=big'));
    expect(profileHash(p)).toBe(profileHash(profileFromQuery(new URLSearchParams('season=spring&size=big'))));
    expect(growTree(p)).toBe(growTree(p)); // same object => growToCached reuses the grown tree
  });

  it('default profile reproduces the tuned row', () => {
    const p = profileFromQuery(new URLSearchParams(''));
    const row = growTree(p);
    expect(row.envelope.heightM).toBe(12);
    expect(row.leaf.sizeM).toBeCloseTo(SOTM_ROW_V1.leaf.sizeM, 6);
    expect(row.leaf.perShootTip).toEqual(SOTM_ROW_V1.leaf.perShootTip);
  });
});
