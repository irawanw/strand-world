/* budgetScale.test.ts - the budget -> distance rule (src/lod/budgetScale.ts).
 * What it pins: the dead band, the monotone shrink, the slow recovery, and the
 * min/1 bounds. A change to BUDGET_SCALE_V1 that lets the scale leave [min, 1] or
 * move inside the dead band is a pop waiting to happen, so it must fail here. */
import { describe, expect, it } from 'vitest';
import { BUDGET_SCALE_V1, BudgetReach, cellMarginM, nextScale } from './budgetScale';

const CAP = 6000;
const c = BUDGET_SCALE_V1;

describe('nextScale', () => {
  it('the throttle history survives a scale that grew back', () => {
    // The counters a gate reads must show a throttled boot flood even after the
    // reach recovered: `scale 1, capHits 0` is what hid the palm cam in P1b.
    const r = new BudgetReach();
    r.end(1000, 1000); // 100 % of the cap: the budget moves the reach in
    r.end(0, 1000); // ... and grows it back once the use falls
    expect(r.shrinkHits).toBe(1);
    expect(r.minScale, 'the low-water mark stays visible').toBeLessThan(1);
    expect(r.scale, 'the reach grew back').toBeGreaterThan(r.minScale);
  });

  it('stays 1 while the budget is under-used', () => {
    for (let i = 0; i < 50; i++) expect(nextScale(1, CAP * 0.5, CAP)).toBe(1);
  });
  it('does not move inside the dead band [low, high]', () => {
    expect(nextScale(0.8, CAP * c.low, CAP)).toBe(0.8);
    expect(nextScale(0.8, CAP * c.high, CAP)).toBe(0.8);
  });
  it('shrinks monotonically while over budget', () => {
    let s = 1;
    let prev = s;
    for (let i = 0; i < 40; i++) {
      s = nextScale(s, CAP, CAP); // the cap fully used, every plan
      expect(s).toBeLessThanOrEqual(prev);
      expect(s).toBeLessThan(prev * 1.0001);
      prev = s;
    }
    expect(s).toBeLessThan(1);
  });
  it('recovers slowly, one step per plan, and stops at 1', () => {
    const from = 0.5;
    expect(nextScale(from, 0, CAP)).toBeCloseTo(from + c.grow, 10);
    let s = from;
    for (let i = 0; i < 400; i++) s = nextScale(s, 0, CAP);
    expect(s).toBe(1);
  });
  it('never goes below min and never above 1', () => {
    let s = 1;
    for (let i = 0; i < 500; i++) s = nextScale(s, CAP * 4, CAP);
    expect(s).toBe(c.min);
    for (let i = 0; i < 500; i++) s = nextScale(s, 0, CAP);
    expect(s).toBe(1);
  });
  it('a cap of 0 (a kind with no budget) keeps the scale, never a NaN', () => {
    expect(nextScale(0.7, 0, 0)).toBe(0.7);
    expect(nextScale(0.7, 12, 0)).toBe(0.7);
  });
  it('is pure: the same numbers give the same answer', () => {
    expect(nextScale(0.62, 5200, CAP)).toBe(nextScale(0.62, 5200, CAP));
  });
});

describe('cellMarginM', () => {
  it('is marginCells grid steps, in metres', () => {
    expect(cellMarginM(8)).toBe(8 * c.marginCells);
    expect(cellMarginM(12)).toBe(12 * c.marginCells);
  });
});

describe('BudgetReach (what a stream runs its distance on)', () => {
  const CELL = 8; // one cell of margin on a 200 m edge

  it('joins inside the edge, and keeps in the band a cell it drew last plan', () => {
    const r = new BudgetReach();
    r.begin(200, CELL);
    expect(r.wants(1, 100 * 100)).toBe(true);
    expect(r.wants(2, 204 * 204)).toBe(false); // in the band but never drawn: out
    r.add(1);
    r.add(2);
    r.end(0, 1000);
    expect([...r.drawn]).toEqual([1, 2]); // the set `pack` writes, in walk order
    r.begin(200, CELL);
    expect(r.wants(2, 204 * 204)).toBe(true); // drawn last plan -> the band holds it
    expect(r.wants(3, 209 * 209)).toBe(false); // past join + margin -> out
  });

  it('forgets the cells a plan did not draw (no stale place to lean on)', () => {
    const r = new BudgetReach();
    r.begin(200, CELL);
    r.add(7);
    r.end(0, 1000);
    r.begin(200, CELL);
    r.end(0, 1000);
    expect([...r.drawn]).toEqual([]);
  });

  it('moves the join edge with the scale, down over budget and back up under it', () => {
    const r = new BudgetReach();
    r.begin(200, CELL);
    expect(r.wants(9, 196 * 196)).toBe(true); // scale 1: 196 < 200
    r.end(2000, 2000); // the cap fully used -> shrink
    expect(r.scale).toBeCloseTo(BUDGET_SCALE_V1.shrink, 10);
    r.begin(200, CELL);
    expect(r.wants(9, 196 * 196)).toBe(false); // 196 > 200 * 0.97, and it was not drawn
    for (let i = 0; i < 300; i++) r.end(0, 2000); // plenty of room -> grow back to 1
    expect(r.scale).toBe(1);
  });

  it('counts the plans the instance cap stopped, and never mixes the two sets', () => {
    const r = new BudgetReach();
    r.capHit();
    expect(r.capHits).toBe(1);
    r.begin(200, CELL);
    r.add(1);
    r.begin(200, CELL); // a begin without a plan in between must not lose the memory
    expect(r.wants(1, 100 * 100)).toBe(true);
  });

  it('a far cell still streaming keeps its place in the reach', () => {
    // The band is [drawM*scale, +marginCells]. A cell that joined at 199 m and is
    // still waiting for its worker reply must not lose its membership: the memory
    // is about DISTANCE, and data arriving late is the normal case at the far edge.
    const r = new BudgetReach();
    const sq = (m: number) => m * m;
    r.begin(200, 8); // join 200 m, leave 208 m
    expect(r.wants(7, sq(199))).toBe(true);
    r.remember(7); // asked for, not packed yet - the records had not arrived
    r.end(0, 1000);
    expect(r.drawn.size, 'nothing arrived, so nothing was packed').toBe(0);
    r.begin(200, 8);
    expect(r.wants(7, sq(204)), 'the cell lost its place while streaming').toBe(true);
    r.add(7); // the worker reply landed; now it is drawn again
    r.end(0, 1000);
    expect([...r.drawn], 'the cell never came back').toEqual([7]);
  });

  it('remembers only what it could draw - the whole reach minus the empty cells (P1b4)', () => {
    // The palm grid is the worst case in the game: cellM 8, drawM 2000 => ~196k cells
    // inside the reach, of which the palm field fills a few hundred. The memory is the
    // WHOLE REACH (a cell the camera passes must ride its margin - the radius-limited
    // band carrier failed the fly route, trees max 57 vs 4, TRACKER 11-14 13:24), so
    // the only thing that makes it affordable is that `remember` is called for a cell
    // with records or PENDING and for no other (cellPlanner.visit).
    const r = new BudgetReach();
    const sq = (m: number) => m * m;
    const R = 250; // cell steps; 250 * 8 m = the 2000 m reach
    const cellKey = (ix: number, iz: number) => (ix + 2 ** 20) * 2 ** 22 + (iz + 2 ** 20);
    // ~1 cell in 500 carries a palm; the rest are cached and EMPTY (the palm field is
    // sparse - that sparsity is exactly what the memory must not pay for).
    const hasRecords = (ix: number, iz: number) => (((ix * 73856093) ^ (iz * 19349663)) >>> 0) % 500 === 0;
    r.begin(2000, 8);
    let inReach = 0;
    let filled = 0;
    for (let ix = -R; ix <= R; ix++) {
      for (let iz = -R; iz <= R; iz++) {
        const dSq = sq((ix + 0.5) * 8) + sq((iz + 0.5) * 8);
        const key = cellKey(ix, iz);
        if (!r.wants(key, dSq)) continue;
        inReach++;
        if (hasRecords(ix, iz)) {
          filled++;
          r.remember(key);
        }
      }
    }
    r.end(0, 1000);
    expect(inReach, 'the walk still sees the whole disc').toBeGreaterThan(190_000);
    expect(r.memCells, 'the memory is not the drawable set').toBe(filled);
    expect(r.memCells, 'a palm-sized field is a few hundred cells, not 196k').toBeLessThan(inReach / 100);
    expect(r.memCells, 'an empty memory means the rule is off, not cheap').toBeGreaterThan(100);
  });

  it('remembers the deep interior too - a cell the camera flew past rides its margin', () => {
    // The fly route, in one cell: a tree cell drawn 60 m from the camera at plan N is
    // 204 m from it at plan N+1 because the camera flew on. It has records, so it is in
    // the memory and leaves at the LEAVE edge, one cell later than a cell it never saw.
    // The band carrier forgot it (a radius limit below the edge) and the fly route read
    // trees 7/12 max 57 against max 4 on the deployed page (TRACKER 11-14 13:24).
    const r = new BudgetReach();
    const sq = (m: number) => m * m;
    r.begin(200, 8);
    r.remember(31); // the cell has records; the planner remembers it
    r.end(0, 1000);
    expect(r.memCells, 'the interior belongs to the memory').toBe(1);
    r.begin(200, 8);
    expect(r.wants(31, sq(204)), 'it left at the leave edge, not at the join edge').toBe(true);
  });

  it('keeps a cell just inside the edge across a worst-case shrink step', () => {
    // The budget pulls the edge in by `shrink` per plan; a cell it passes over must not
    // vanish in that step - that is the flip cellEdge.ts exists to stop.
    const r = new BudgetReach();
    const sq = (m: number) => m * m;
    r.begin(200, 8); // join 200, leave 208
    r.remember(11); // a drawn cell just inside the edge
    r.end(2000, 2000); // the cap fully used -> one shrink step
    expect(r.memCells, 'a cell at the edge must be remembered').toBe(1);
    r.begin(200, 8); // join 194, band [194, 202]
    expect(r.wants(11, sq(196)), 'the shrink dropped it with no margin').toBe(true);
  });

  it('costs nothing for a cell with nothing to draw, and still draws it', () => {
    // An EMPTY cached cell and an UNCACHED one are never remembered (cellPlanner.visit).
    // That is free: `wants` answers the interior from the square test alone, and an
    // uncached cell is handed to `obtainCell` whether or not history knows its key.
    const r = new BudgetReach();
    const sq = (m: number) => m * m;
    r.begin(200, 8);
    r.end(0, 1000); // a plan that remembered nothing at all
    expect(r.memCells, 'nothing to draw, nothing remembered').toBe(0);
    r.begin(200, 8);
    expect(r.wants(12, sq(50)), 'a cell the memory forgot still draws').toBe(true);
  });
});
