/* placementSplat.test.ts - growth reads the LIVE rule table, in both modes (RL3.1b).
 * What this pins, and why it is worth a file: planner review RL3.1 sent CP3.1 back
 * because the real-mode plate had lost the pine, the boulder, the palms and the bushes
 * (`bench/review/rl31/c1_before_after.jpg`). Two separate mistakes caused it, and this
 * file pins both:
 *  1. every placement table is keyed by a LIVE `MatId`, so a real-only row must carry a
 *     `role` pointing at the live layer whose ground it replaces (else the weight falls
 *     out of the lookup and nothing grows there);
 *  2. a `role` alone is not enough, because the real rows are also new COMPETITORS:
 *     `meadow_thatch` beats `dirt`, so trees move onto dry steppe (real c1: 1176 -> 1402),
 *     and `scree` beats `rock`, so the boulder census thins (456 -> 323). Growth must
 *     therefore score the eight live rows - which is what `placementWeights` is.
 * Inputs: the shipped tables and a sweep of the space the three real bands live in.
 * Invariants tested: roles are live ids; `placementWeights` never returns a real-only
 * layer armed OR unarmed; and its answer is the same in both modes, which is the census
 * gate in unit form (the plate gate is `bench/golden/rl31b_c1_real` vs `rl211g_c1_real_base`).
 * How to change safely: if a real row is ever supposed to gate growth, that is a planner
 * decision - change the rule table, not this test. */
import { describe, expect, it, afterEach } from 'vitest';
import { armReal } from '../../config/realism';
import { MATERIALS_LIVE_V1, MATERIALS_V1 } from '../../config/materials';
import { placementWeights } from './placementSplat';
import { splatWeights, type SplatQuery } from './splat';

/** The corners of the space the three REAL bands live in (materials.test.ts' sweep). */
function sweep(): SplatQuery[] {
  const out: SplatQuery[] = [];
  for (const slopeDeg of [2, 12, 25, 30, 40, 60]) {
    for (const heightM of [2, 400, 1300]) {
      for (const moisture of [0.05, 0.3, 0.55, 0.8, 0.95]) {
        for (const forest of [0, 0.2, 0.45, 0.7, 0.95]) {
          out.push({ slopeDeg, heightM, moisture, forest, curvature: 0 });
        }
      }
    }
  }
  return out;
}

const liveIds = new Set(MATERIALS_LIVE_V1.map((m) => m.id));
const realRows = MATERIALS_V1.filter((m) => m.rule.realOnly === true);
const liveLayerCount = MATERIALS_LIVE_V1.length;

afterEach(() => armReal(false));

describe('the growth splat (RL3.1b)', () => {
  it('gives every row a role, and every role is a LIVE id', () => {
    for (const m of MATERIALS_V1) expect(liveIds.has(m.role), m.id).toBe(true);
  });

  it('maps the three REAL rows onto the live layer each one replaces in the look', () => {
    const byId = Object.fromEntries(MATERIALS_V1.map((m) => [m.id, m.role]));
    expect(byId.meadow_thatch).toBe('grass_ground');
    expect(byId.forest_litter).toBe('forest_floor');
    expect(byId.scree).toBe('gravel');
    expect(realRows.length).toBe(3);
  });

  it('never hands growth a REAL-only layer, armed or unarmed', () => {
    for (const real of [false, true]) {
      armReal(real);
      for (const q of sweep()) {
        for (const w of placementWeights(q)) {
          expect(w.layer < liveLayerCount, `layer ${w.layer} at ${JSON.stringify(q)}`).toBe(true);
        }
      }
    }
  });

  it('answers the SAME weights with the mode on and off - the census cannot move', () => {
    for (const q of sweep()) {
      armReal(false);
      const off = placementWeights(q);
      armReal(true);
      const on = placementWeights(q);
      expect(on).toEqual(off);
    }
  });

  it('proves the trap it is guarding: the real table DOES move the weights growth reads', () => {
    // A dry lowland slope: `meadow_thatch` out-scores `dirt` there, so scoring the real
    // table for growth would hand a tree-friendly layer to ground that grew almost none.
    const q: SplatQuery = { slopeDeg: 12, heightM: 400, moisture: 0.2, forest: 0, curvature: 0 };
    armReal(true);
    const real = splatWeights(q);
    const growth = placementWeights(q);
    expect(real.some((w) => w.layer >= liveLayerCount)).toBe(true);
    expect(growth.some((w) => w.layer >= liveLayerCount)).toBe(false);
  });
});
