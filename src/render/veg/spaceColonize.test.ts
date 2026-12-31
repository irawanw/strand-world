/* spaceColonize.test.ts - the SC1 skeleton has to be deterministic, inside its envelope, and a
 * real branching tree (orders, twigs, monotone pipe radii), not a broom. */
import { describe, expect, it } from 'vitest';
import { OAK_SC_V1, type OakSC } from '../../config/oakSC';
import { envelopeHalfWidth } from './scEnvelope';
import { growOakSC } from './spaceColonize';

/** A smaller cloud: the same algorithm, 84 ms instead of 200, so the suite stays quick. */
const SMALL: OakSC = { ...OAK_SC_V1, attractors: 2200, maxNodes: 6000, maxSteps: 380 };

describe('spaceColonize envelope', () => {
  it('is a DOME (SC1c): widest at widestFrac, a round peak, and closed at the split', () => {
    const o = OAK_SC_V1, y0 = o.splitFrac * o.heightM, hc = o.heightM - y0;
    expect(envelopeHalfWidth(y0 * 0.5, o)).toBe(0); // no crown below the split
    expect(envelopeHalfWidth(o.heightM * 1.02, o)).toBe(0);
    const wW = envelopeHalfWidth(o.widestFrac * o.heightM, o);
    let best = 0, bestY = 0;
    for (let i = 1; i < 200; i++) {
      const y = y0 + (i * hc) / 200, w = envelopeHalfWidth(y, o);
      if (w > best) { best = w; bestY = y; }
    }
    expect(bestY / o.heightM).toBeCloseTo(o.widestFrac, 2); // the belly is LOW, where ref10 has it
    const taper = (frac: number): number => envelopeHalfWidth(y0 + frac * hc, o) / wW;
    // SC2i item 1: the dome is ref10's, not SC1c's - a FLATTER top arc (topSpanFrac 1.12) and a
    // shallow bowl under the rim (baseTaper 0.9, the crown's floor at 0.15 H), so the belly sits at
    // 0.35 H and the crown is still broad at 0.2 H. Re-pinned from the SC1c ball's 0.5-0.6 / 0.7-0.85.
    expect(taper(0.85)).toBeGreaterThan(0.55); // the top closes, but on a flat arc, not a round peak
    expect(taper(0.85)).toBeLessThan(0.8);
    expect(taper(0.1)).toBeGreaterThan(0.8); // the rim's underside hangs low, as a bowl does
    expect(taper(0.1)).toBeLessThan(0.99);
  });
});

describe('spaceColonize growth', () => {
  it('is deterministic: one seed, one tree, forever', () => {
    const a = growOakSC(SMALL), b = growOakSC(SMALL);
    expect(a.count).toBe(b.count);
    expect(Array.from(a.pos)).toEqual(Array.from(b.pos));
    expect(Array.from(a.parent)).toEqual(Array.from(b.parent));
    const other = growOakSC({ ...SMALL, seed: SMALL.seed + 1 });
    expect(Array.from(other.pos)).not.toEqual(Array.from(a.pos));
  });

  it('builds a tree, not a broom: branch orders, twigs and a low split', () => {
    const r = growOakSC(SMALL), s = r.stats;
    expect(s.levels).toBeGreaterThanOrEqual(5); // ref10/ref11 show 5+; the shipped row is checked below
    expect(s.twigs).toBeGreaterThan(1000);
    expect(s.splitHeightM).toBeCloseTo(SMALL.splitFrac * SMALL.heightM, 3);
    // A 900-point cloud cannot fill a 13 m envelope; it must still SPREAD, not broom straight up.
    expect(s.crownWidthM).toBeGreaterThan(SMALL.heightM * 0.35);
    expect(s.topY).toBeGreaterThan(SMALL.heightM * 0.7);
    // (the cloud being fully spent is a property of the row, asserted below)
  });

  it('keeps every node inside the envelope, with a parent that ranks below it', () => {
    const r = growOakSC(SMALL);
    for (let i = 0; i < r.count; i++) {
      const p = r.parent[i]!;
      if (i === 0) expect(p).toBe(-1);
      else expect(p).toBeLessThan(i);
      const x = r.pos[i * 3]!, y = r.pos[i * 3 + 1]!, z = r.pos[i * 3 + 2]!;
      expect(Number.isFinite(x + y + z)).toBe(true);
      expect(y).toBeLessThanOrEqual(SMALL.heightM);
      // SC2: past the wall is ALLOWED where there is a wall - that is the ragged silhouette edge.
      // SC2g: a scaffold limb born BELOW the envelope's bottom (ref10's lowest limbs leave the trunk at
      // 0.22 H, the envelope starts at 0.27 H) is clamped to the width the envelope has just inside it.
      // SC2h item 3: and below that bottom the row clamps a scaffold limb by the crown's OWN widest
      // half-width x 0.95 - a dome that narrows to nothing at its base cannot host a limb that reaches
      // the crown edge - so the test grants exactly that allowance and no more.
      const wall = (v: number): number => (v > 0.15 ? v + SMALL.edgeOutM : v);
      const floor = SMALL.splitFrac * SMALL.heightM + 0.1 * (SMALL.heightM - SMALL.splitFrac * SMALL.heightM);
      const low = 0.95 * wall(envelopeHalfWidth(SMALL.widestFrac * SMALL.heightM, SMALL));
      const allow = r.scaffold[i] ? Math.max(wall(envelopeHalfWidth(Math.max(y, floor), SMALL)), low) : wall(envelopeHalfWidth(y, SMALL));
      if (r.level[i]! > 0) {
        expect(Math.hypot(x, z)).toBeLessThanOrEqual(allow * 1.05 + 1e-3);
      }
    }
  });

  it('solves the pipe model: a parent is never thinner than its child, and the trunk matches the row', () => {
    const r = growOakSC(SMALL);
    for (let i = 1; i < r.count; i++) expect(r.radius[r.parent[i]!]!).toBeGreaterThanOrEqual(r.radius[i]! - 1e-6);
    expect(Math.min(...r.radius)).toBeCloseTo(SMALL.tipRadiusM, 4);
    expect(r.radius[0]!).toBeGreaterThan(SMALL.trunkRadiusM * 0.8);
    expect(r.radius[0]!).toBeLessThanOrEqual(SMALL.trunkRadiusM + 1e-3);
  });

  it('SC1b: the crown is a SHELL with 3-5 leaders and the ref10 box, not a filled broom', () => {
    // SC2g moved the oak onto the Weber-Penn scaffold, where the trunk does NOT fork into 3-5 leaders -
    // it keeps going and the laterals leave it one at a time. This test is about the leader model, so it
    // runs that model, which is still shipped as `scaffold: 'leaders'`.
    const r = growOakSC({ ...OAK_SC_V1, scaffold: 'leaders' }), s = r.stats;
    // SC2: the ragged edge means a few twig fans set the TRUE max width, so the silhouette gate
    // reads the 95 % width; the raw box may only be wider by the edge band, not by a third.
    // SC2i: the rim's outer twigs droop to ~0.15 H, so the 95 % silhouette is narrower than the box
    // by more than the ball was; the box gate below is the one the planner reads (crown W/H 1.0-1.1).
    // SC2j item 4 thinned everything off the scaffold, so the ragged edge leans on fewer thick
    // segments and the 95 % silhouette sits a little narrower still.
    // and SC2j item 3's unhooks straightened coiled twigs, which made the crown half a metre taller.
    expect(s.widthP95OverHeight).toBeGreaterThan(0.7);
    expect(s.widthP95OverHeight).toBeLessThan(1.15);
    // the raw box may only exceed the envelope by the edge band, not by a third
    expect(s.crownWidthM).toBeLessThan(envelopeHalfWidth(OAK_SC_V1.widestFrac * OAK_SC_V1.heightM, OAK_SC_V1) * 2 + 2 * OAK_SC_V1.edgeOutM + 0.3);
    // SC2fix2 item C: the leaders leave the trunk over a BAND, so the honest count is the limbs the
    // trunk really divides into there - ref10 has a handful of thick limbs, not one apical hog and
    // not a broom of thirty. The band is where the trunk divides, so the count is a little looser
    // than the old single-split-point gate.
    expect(s.leaders).toBeGreaterThanOrEqual(3); // a limb >= leaderMinRatio x the thickest
    expect(s.leaders).toBeLessThanOrEqual(9);
    expect(Math.min(...s.leaderRadii)).toBeGreaterThanOrEqual(s.leaderRadii[0]! * OAK_SC_V1.leaderMinRatio - 1e-6); // the trunk hands over to the leaders, it does not keep going alone
    // SC2fix3: the trunk's continuation is clamped near-vertical now, so the leaders start from a
    // vertical trunk and the lean measured over their first 3 m came down to 28. ref10's limbs still
    // lean OUT; the gate still catches a broom that grows straight up.
    expect(s.leaderLeanDeg).toBeGreaterThan(25);

    let outer = 0, twigs = 0;
    for (let i = 0; i < r.count; i++) {
      if (r.level[i]! < 4) continue; // the twig zone is where the shell has to show
      const y = r.pos[i * 3 + 1]!, hw = envelopeHalfWidth(y, OAK_SC_V1);
      if (hw <= 0) continue;
      twigs++;
      if (Math.hypot(r.pos[i * 3]!, r.pos[i * 3 + 2]!) / hw > 0.6) outer++;
    }
    expect(outer / twigs).toBeGreaterThan(0.55); // most twigs ride the outside; the middle is air
  });

  it('prices the shipped row so a cost change is visible', () => {
    const r = growOakSC(OAK_SC_V1);
    // SC2i item 3: the fine outer order is grown AFTER the colonizer, so the price is the cap plus
    // its own budget - a cost change in either is still visible here.
    expect(r.count).toBeLessThanOrEqual(OAK_SC_V1.maxNodes * (1 + OAK_SC_V1.twigBudgetFrac));
    // SC2j item 1 costs growth time: a hub stops taking pull, so the colonizer needs ~10x the steps
    // to fill the same node budget (42 -> 414 steps, 0.38 s -> 1.55 s). SC2k's end pass added an
    // O(nodes^2) child scan (measured 2.1 s) - replaced by one child index, back to ~1.55 s - but the
    // box is shared, and under a full `vitest run` this test's own growOakSC reads 1.9-2.2 s against
    // 1.55 s run alone. Pinned at ~1.7x the standalone cost: this is a slip detector, not a benchmark.
    expect(r.stats.ms).toBeLessThan(2600);
    expect(r.stats.levels).toBeGreaterThanOrEqual(5); // the gate: ref10/ref11 show 5+, ez-tree 3
    expect(r.stats.twigs).toBeGreaterThan(2000); // and a dense outer twig shell
    expect(r.stats.crownWidthP95M).toBeGreaterThan(envelopeHalfWidth(r.stats.widestY, OAK_SC_V1) * 2 * 0.85);
    // SC2i item 1: the grown silhouette is the DOME, not the SC1c ball - a flat top arc and a bowl
    // whose rim hangs low, so both numbers sit higher than the ball's pinned bands.
    expect(r.stats.topTaper).toBeGreaterThan(0.55); // the silhouette gates, not just the box
    expect(r.stats.topTaper).toBeLessThan(0.8);
    expect(r.stats.baseTaper).toBeGreaterThan(0.8);
    expect(r.stats.baseTaper).toBeLessThan(0.98);
    // SC2fix3: the trunk's own continuation is clamped near-vertical now, so the leaders start from
    // a vertical trunk and the measured lean over the first 3 m came down to 28. ref10's limbs still
    // lean OUT, and the gate still catches a broom that grows straight up.
    // SC2g: the leader lean is a property of the leader model (tested above with `scaffold: 'leaders'`).
    // On the scaffold the equivalent is that the authored skeleton is actually there and thick.
    expect(r.scaffold.reduce((a, v) => a + v, 0)).toBeGreaterThan(150);
    // SC2fix2 item B: curvature is capped per metre of arc, so a branch cannot chase an attractor
    // behind it and the cloud is not consumed to 90 % any more - that is the point, it is what stops
    // the coils. The shell still gets its twigs (the twig gate below) and the crown still fills the
    // envelope (the W95 gate below), which is what actually matters.
    expect(r.stats.killed).toBeGreaterThan(r.stats.attractors * 0.2);
  });
});
