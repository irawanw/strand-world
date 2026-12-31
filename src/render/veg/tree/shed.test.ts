/* shed.test.ts - branch death, pinned: an axis starves only while its resource ratio stays
 * under the row's line (one good year resets the clock), the trunk axis never dies, a cut axis
 * leaves the arrays at the year's compaction with every index remapped and parent < index
 * intact, and the counter rides the remap. The defect shapes: orphaned wood whose host no
 * longer claims it (the compaction bug this test caught first), and shed eating the bole. */
import { describe, expect, it } from 'vitest';
import { apicalAbort, compactSkeleton, newShedState, shed } from './shed';
import type { ShedRow } from './shed';
import type { Metamer, Skeleton } from './types';

const ROW: ShedRow = { shedRatio: 0.02, shedYears: 2, lowBranchPruningFactor: 0, apicalAbortP: [0] };

function mm(p: Partial<Metamer>): Metamer {
  return {
    parent: -1, main: -1, lat: -1, p0: [0, 0, 0], p1: [0, 1, 0], dir: [0, 1, 0],
    order: 0, year: 0, q: 0, v: 0, apicalAlive: true, latAlive: true, ...p,
  };
}

/** root(0) -> main chain 1,2; lateral axis 3 -> 4 -> 5 hanging on the root. */
function tree(): Skeleton {
  return {
    m: [
      mm({ main: 1, lat: 3, q: 6 }), // root flow sets the tree mean (6/6 = 1, line = 0.02)
      mm({ parent: 0, main: 2, order: 0, q: 1 }),
      mm({ parent: 1, order: 0, q: 1 }),
      mm({ parent: 0, main: 4, order: 1, q: 1 }),
      mm({ parent: 3, main: 5, order: 1, q: 1 }),
      mm({ parent: 4, order: 1, q: 1 }),
    ],
  };
}

describe('shed', () => {
  it('starves an axis over consecutive years, then cuts it at the host', () => {
    const sk = tree();
    const st = newShedState(sk.m.length);
    for (const m of sk.m.slice(3)) m.q = 0; // the lateral subtree captures nothing
    expect(shed(sk, ROW, st)).toBe(0); // year 1: starving, not dead
    expect(sk.m[0]!.lat).toBe(3);
    expect(shed(sk, ROW, st)).toBe(1); // year 2: shedYears reached
    expect(sk.m[0]!.lat).toBe(-1);
  });

  it('one good year resets the consecutive counter', () => {
    const sk = tree();
    const st = newShedState(sk.m.length);
    for (const m of sk.m.slice(3)) m.q = 0;
    shed(sk, ROW, st);
    sk.m[3]!.q = 1; // a year above the line
    expect(shed(sk, ROW, st)).toBe(0);
    expect(st.starve[3]).toBe(0);
    sk.m[3]!.q = 0;
    expect(shed(sk, ROW, st)).toBe(0); // counting starts over, not at shedYears - 1
  });

  it('never sheds order 0, however starved', () => {
    const sk = tree();
    const st = newShedState(sk.m.length);
    for (const m of sk.m.slice(3)) m.q = 0; // the lateral starves; the trunk axis still flows
    for (let i = 0; i < 5; i++) expect(shed(sk, ROW, st)).toBe(i === 0 ? 0 : i === 1 ? 1 : 0);
    expect(sk.m[0]!.main).toBe(1); // the bole stands
  });

  it('shedYears <= 0 disables shedding', () => {
    const sk = tree();
    for (const m of sk.m.slice(3)) m.q = 0;
    const st = newShedState(sk.m.length);
    for (let i = 0; i < 5; i++) expect(shed(sk, { shedRatio: 0.02, shedYears: 0, lowBranchPruningFactor: 0, apicalAbortP: [0] }, st)).toBe(0);
    expect(sk.m[0]!.lat).toBe(3);
  });
});

describe('compactSkeleton', () => {
  it('drops the cut subtree and remaps every index, keeping parent < index', () => {
    const sk = tree();
    sk.m[0]!.lat = -1; // as shed would leave it
    expect(compactSkeleton(sk)).toBe(true);
    expect(sk.m.length).toBe(3);
    expect(sk.m.map((m) => m.parent)).toEqual([-1, 0, 1]);
    expect(sk.m[0]!.main).toBe(1);
    sk.m.forEach((m, i) => {
      if (m.parent >= 0) expect(m.parent).toBeLessThan(i);
    });
  });

  it('drops a node whose parent no longer claims it (no orphans after a cut)', () => {
    const sk = tree();
    sk.m[4]!.parent = 0; // an orphan: root is reachable but lists neither main nor lat (5 hangs off 4)
    expect(compactSkeleton(sk)).toBe(true);
    expect(sk.m.length).toBe(4); // 4 and its subtree 5 go with it
    sk.m.forEach((m, i) => {
      if (m.parent < 0) return;
      const p = sk.m[m.parent]!;
      expect(p.main === i || p.lat === i).toBe(true); // every survivor is claimed
    });
  });

  it('is a no-op (false, arrays untouched) when nothing was cut', () => {
    const sk = tree();
    expect(compactSkeleton(sk)).toBe(false);
    expect(sk.m.length).toBe(6);
  });

  it('remaps the starve counter alongside the links', () => {
    const sk = tree();
    const st = newShedState(sk.m.length);
    st.starve[4] = 1; // a counter inside the doomed subtree
    st.starve[2] = 2; // one that survives, index unchanged here
    sk.m[0]!.lat = -1;
    compactSkeleton(sk, st);
    expect(st.starve.length).toBe(3);
    expect(st.starve[2]).toBe(2);
    expect(Array.from(st.starve).reduce((a, b) => a + b, 0)).toBe(2);
  });
});

describe('low-branch pruning (Stava 2014, OAK3-2e)', () => {
  /** trunk 0 -> 1 (top 4 m); LOW limb idx2 bases at the root's p1 (0.5 m); HIGH limb idx3
   * bases at the trunk top (4 m). Bases are host p1 exactly, as extend guarantees. */
  function tall(): Skeleton {
    return {
      m: [
        mm({ main: 1, lat: 2, q: 6, p0: [0, 0, 0], p1: [0, 0.5, 0] }),
        mm({ parent: 0, lat: 3, order: 0, q: 6, p0: [0, 0.5, 0], p1: [0, 4, 0] }),
        mm({ parent: 0, order: 1, q: 6, p0: [0, 0.5, 0], p1: [1, 1, 0] }),
        mm({ parent: 1, order: 1, q: 6, p0: [0, 4, 0], p1: [1, 4.4, 0] }),
      ],
    };
  }

  it('cuts order-1 limb bases below factor x height the same year, keeps the high limb', () => {
    const sk = tall();
    const st = newShedState(sk.m.length);
    const row = { shedRatio: 0, shedYears: 0, lowBranchPruningFactor: 0.2, apicalAbortP: [0] }; // line = 0.2 x 4
    expect(shed(sk, row, st)).toBe(1);
    expect(sk.m[0]!.lat).toBe(-1); // low limb cut at the host
    expect(sk.m[1]!.lat).toBe(3); // high limb untouched
    expect(compactSkeleton(sk, st)).toBe(true);
    expect(sk.m.length).toBe(3); // low limb subtree gone, trunk + high limb remain
    expect(sk.m.some((x) => x.p0[1] === 0.5 && x.order === 1)).toBe(false);
  });

  it('never cuts the trunk (order 0) and does nothing when disabled', () => {
    const off = tall();
    expect(shed(off, { shedRatio: 0, shedYears: 0, lowBranchPruningFactor: 0, apicalAbortP: [0] }, newShedState(4))).toBe(0);
    expect(off.m[0]!.lat).toBe(2);
    const sk = tall();
    expect(shed(sk, { shedRatio: 0, shedYears: 0, lowBranchPruningFactor: 0.9, apicalAbortP: [0] }, newShedState(4))).toBe(1);
    expect(sk.m[0]!.main).toBe(1); // trunk chain intact even with the line at 90% height
    expect(sk.m[1]!.lat).toBe(3); // 4 m base > 3.6 m line: even the high limb lives
  });
});

describe('3 sympodial elbows (apicalAbort, OAK3-3)', () => {
  const AROW: ShedRow = { shedRatio: 0.02, shedYears: 0, lowBranchPruningFactor: 0, apicalAbortP: [0, 1, 1] };

  /** root(0)->1->2 trunk; limb axis 3->4->5 on the root; twig 6 (order 2) hangs on limb 4. */
  function limbTree(): Skeleton {
    return {
      m: [
        mm({ main: 1, lat: 3, q: 6 }),
        mm({ parent: 0, main: 2, order: 0, q: 1 }),
        mm({ parent: 1, order: 0, q: 1 }),
        mm({ parent: 0, main: 4, order: 1, q: 1 }),
        mm({ parent: 3, main: 5, lat: 6, order: 1, q: 1 }),
        mm({ parent: 4, order: 1, q: 1 }),
        mm({ parent: 4, order: 2, q: 1 }),
      ],
    };
  }

  it('the terminal bud dies and the nearest lateral below takes the axis over', () => {
    const sk = limbTree();
    expect(apicalAbort(sk, AROW, 123)).toBe(2); // p 1: the limb tip AND the twig tip both die
    expect(sk.m[5]!.apicalAlive).toBe(false);
    expect(sk.m[4]!.main).toBe(6); // link moved ONCE: the twig is the continuation
    expect(sk.m[4]!.lat).toBe(-1);
    expect(sk.m[6]!.order).toBe(1); // the elbow keeps the AXIS order (invariant: main child)
  });

  it('order-0 never aborts and p 0 is a no-op', () => {
    const sk = limbTree();
    expect(apicalAbort(sk, { ...AROW, apicalAbortP: [0] }, 123)).toBe(0);
    expect(sk.m[5]!.apicalAlive).toBe(true);
    const sk2 = { m: [mm({ main: 1, q: 3 }), mm({ parent: 0, main: 2, order: 0, q: 1 }), mm({ parent: 1, order: 0, q: 1 })] };
    expect(apicalAbort(sk2, AROW, 7)).toBe(0); // a whip (all order 0) never aborts
  });

  it('same tree, same seed, same result (determinism)', () => {
    const a = limbTree();
    const b = limbTree();
    apicalAbort(a, AROW, 9);
    apicalAbort(b, AROW, 9);
    expect(a.m.map((m) => [m.main, m.lat, m.order, m.apicalAlive ? 1 : 0])).toEqual(b.m.map((m) => [m.main, m.lat, m.order, m.apicalAlive ? 1 : 0]));
  });
});
