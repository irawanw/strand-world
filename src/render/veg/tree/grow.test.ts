/* grow.test.ts - the year loop's two structural promises, pinned:
 * HISTORY IS IMMUTABLE - every random draw a year makes flows from yearSeed(seed, year), so a
 * run to year 12 reproduces the same tree at year 10 as a run that stops there (the review's
 * test); and the FULL row grows a CLEAN, self-pruned tree at a sane size with capped
 * internodes, byte-identical between runs. */
import { describe, expect, it } from 'vitest';
import { growTo, yearSeed } from './grow';
import { checkSkeleton } from './types';
import { SOTM_ROW_V1 } from '../../../config/trees/heroRow';
import { defaultProfile, growTree } from '../../../config/trees/profile';

const SEED = 4242;

describe('yearSeed', () => {
  it('is stable per (seed, year) and differs across years', () => {
    expect(yearSeed(SEED, 3)).toBe(yearSeed(SEED, 3));
    expect(yearSeed(SEED, 3)).not.toBe(yearSeed(SEED, 4));
    expect(yearSeed(SEED, 3)).not.toBe(yearSeed(999, 3));
    expect(Number.isInteger(yearSeed(SEED, 7))).toBe(true);
  });
});

describe('the year loop', () => {
  it('a 12-year run equals a 10-year run at year 10 (adding years never rewrites history)', () => {
    let atTenIn12 = '';
    growTo(SOTM_ROW_V1, SEED, 12, (y, sk) => {
      if (y === 10) atTenIn12 = JSON.stringify(sk.m);
    });
    let atTenIn10 = '';
    growTo(SOTM_ROW_V1, SEED, 10, (y, sk) => {
      if (y === 10) atTenIn10 = JSON.stringify(sk.m);
    });
    expect(atTenIn12).not.toBe('');
    expect(atTenIn12).toBe(atTenIn10);
  });

  it('is deterministic: the same (row, seed, years) gives a byte-identical tree', () => {
    const a = growTo(SOTM_ROW_V1, SEED, 5);
    const b = growTo(SOTM_ROW_V1, SEED, 5);
    expect(JSON.stringify(a.sk.m)).toBe(JSON.stringify(b.sk.m));
    expect(JSON.stringify(a.stats)).toBe(JSON.stringify(b.stats));
  });

  it('the full row grows a clean, self-pruned tree of sane size', () => {
    const r = growTo(SOTM_ROW_V1, SEED);
    expect(r.stats.clean).toBe(true);
    expect(r.stats.metamers).toBeGreaterThan(500);
    expect(r.stats.heightM).toBeGreaterThan(6);
    expect(r.stats.axesCut).toBeGreaterThan(0); // shedding did its job
    expect(r.stats.maxInternodeM).toBeLessThanOrEqual(2 * Math.max(...SOTM_ROW_V1.internodeM) + 1e-6);
    expect(r.stats.widestRowFrac).toBeGreaterThan(0);
    expect(r.stats.widestRowFrac).toBeLessThan(1);
    expect(r.stats.wOverH).toBeGreaterThan(0.3);
    expect(r.stats.trunkR).toBeGreaterThan(SOTM_ROW_V1.tipRadiusM);
  });

  it('N11c: scaled sizes grow the reference architecture (no shed collapse) and the fill adds tips', () => {
    const at = (heightM: number) => {
      const row = growTree({ ...defaultProfile(), heightM });
      return { row, g: growTo(row, 1) };
    };
    const med = at(12);
    const big = at(18); // s=1.5 once collapsed to 12 metamers when growth params were s-scaled
    const vbig = at(25);
    for (const { g } of [med, big, vbig]) {
      expect(g.stats.metamers).toBeGreaterThan(10000);
      expect(g.stats.wOverH).toBeGreaterThanOrEqual(0.95);
      expect(g.stats.wOverH).toBeLessThanOrEqual(1.3);
      expect(g.stats.heightM).toBeGreaterThan(0);
    }
    expect(big.g.sk.m.length).toBeGreaterThan(med.g.sk.m.length); // fill added tips
    expect(vbig.g.sk.m.length).toBeGreaterThan(big.g.sk.m.length);
    expect(vbig.g.stats.trunkR).toBeGreaterThan(0.45); // pipe-model bole
    expect(vbig.row.fillYears ?? 0).toBeGreaterThan(big.row.fillYears ?? 0);
    expect(checkSkeleton(vbig.g.sk)).toEqual([]); // fill growth keeps every structural invariant
  }, 30_000);

  it('the grown tree is structurally clean (bands held at growth time; bend moves angles), radii monotone', () => {
    const r = growTo(SOTM_ROW_V1, SEED);
    // Structural invariants (attachment, links, dir-along-segment, one root) hold on the
    // FINAL, decades-bent skeleton. The insertion BANDS are a growth-time law - stats.clean
    // proves they held every year before that year's bend (grow.ts); gravity bending then
    // rotates limbs toward horizontal on purpose (bend.ts), so the bands do NOT hold on the
    // final geometry and are deliberately not re-checked here.
    expect(checkSkeleton(r.sk)).toEqual([]);
    for (const m of r.sk.m) {
      const c = m.main;
      if (c >= 0 && m.parent >= 0) expect(r.radii.r[m.parent] ?? 0).toBeGreaterThanOrEqual(r.radii.r[c] ?? 0);
    }
  });

  it('the root whip is never moved and every metamer knows its year', () => {
    const r = growTo(SOTM_ROW_V1, SEED, 4);
    expect(r.sk.m[0]!.p1).toEqual([0, SOTM_ROW_V1.rootM, 0]);
    expect(r.sk.m[0]!.year).toBe(0);
    for (const m of r.sk.m) expect(m.year).toBeLessThanOrEqual(4);
  });
});

describe('2f weep gates (the 2e plate defect)', () => {
  const s = growTo(SOTM_ROW_V1, SEED).stats; // the committed 40-year row
  it('no order>=1 internode points more than 45 deg below horizontal (oaks do not weep)', () => {
    expect(s.maxDownDeg).toBeLessThanOrEqual(45);
  });
  it('no order-1 axis tip hangs below 0.12 H (ref10 tips sit ~0.15 H)', () => {
    expect(s.minTipFrac).toBeGreaterThanOrEqual(0.12);
  });
  it('and the tree is still a clean, gate-shaped oak', () => {
    expect(s.clean).toBe(true);
    expect(s.boleFrac).toBeGreaterThanOrEqual(0.18);
    expect(s.boleFrac).toBeLessThanOrEqual(0.26);
  });
});
