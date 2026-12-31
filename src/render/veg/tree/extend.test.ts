/* extend.test.ts - one year of growth, pinned by hand: n = min(floor(v), cap) metamers whose
 * TOTAL length is internodeM * v; the first lateral metamer on the insertion heading EXACTLY
 * (tropism and V only from the second internode on); the turn per metamer capped by
 * asin(xi + |eta|) + jitterDeg by construction; links and bud flags move exactly as the
 * contract says (a bud that shoots is consumed; a dormant one simply persists); the grown tree
 * passes checkSkeleton; the occupancy kill covers NEW segments only; and the whole year is a
 * deterministic function of (tree, env, vigour, markers, row, seed). */
import { describe, expect, it } from 'vitest';
import { lateralBudDir } from './budEnv';
import type { BudEnv } from './budEnv';
import type { BudVigour } from './allocate';
import { extend } from './extend';
import type { ExtendRow } from './extend';
import { checkSkeleton } from './types';
import type { Metamer, Skeleton, SkeletonRules, Vec3 } from './types';

const ROW: ExtendRow = {
  internodeM: [0.5],
  maxMetamersPerYear: [4],
  maxStretch: 2,
  xi: 0.2,
  eta: [0, 0],
  maxDownGrowDeg: 0,
  jitterDeg: 0,
  occupancyR: 0.5,
  branchAngleDeg: [70, 60],
  phyllotaxisDeg: 137.5,
};

const RULES: SkeletonRules = { branchAngleDeg: [70, 60], minInsertionDeg: [35, 35], jitterDeg: 0 };

function stick(): Skeleton {
  const m: Metamer = {
    parent: -1, main: -1, lat: -1, p0: [0, 0, 0], p1: [0, 1, 0], dir: [0, 1, 0],
    order: 0, year: 0, q: 0, v: 0, apicalAlive: true, latAlive: true,
  };
  return { m: [m] };
}

function vigOf(vBudA: number[], vBudL: number[]): BudVigour {
  return { vBudA: Float32Array.from(vBudA), vBudL: Float32Array.from(vBudL) };
}

function envWith(vOptA: number[] = [0, 0, 0], vOptL: number[] = [0, 0, 0]): BudEnv {
  return {
    qA: new Float32Array(1), qL: new Float32Array(1),
    winsA: new Uint32Array(1), winsL: new Uint32Array(1),
    vOptA: Float32Array.from(vOptA), vOptL: Float32Array.from(vOptL),
    winners: new Int32Array(0),
  };
}

const NO_MARKERS = new Float32Array(0);

function angleDeg(a: Vec3, b: Vec3): number {
  const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b));
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

describe('extend - apical shoot', () => {
  it('grows n = min(floor(v), cap) metamers of total length internodeM * v', () => {
    const sk = stick();
    extend(sk, envWith(), vigOf([2.5], [0]), NO_MARKERS, ROW, 7, 3);
    expect(sk.m.length).toBe(3); // n = floor(2.5) = 2
    expect(sk.m[0]!.main).toBe(1);
    expect(sk.m[1]!.main).toBe(2);
    expect(sk.m[0]!.apicalAlive).toBe(false); // the bud BECAME the shoot
    expect(sk.m[1]!.apicalAlive).toBe(true); // the apical bud now sits at the new tip
    expect(sk.m[2]!.p1[1]).toBeCloseTo(1 + 0.5 * 2.5, 9); // total 1.25 m straight up
    for (const mm of sk.m.slice(1)) {
      expect(mm.year).toBe(3);
      expect(mm.q).toBe(0);
      expect(mm.v).toBe(0);
      expect(mm.lat).toBe(-1);
      expect(mm.latAlive).toBe(true); // every new metamer carries a lateral bud
      expect(mm.order).toBe(0);
    }
  });

  it('caps at maxMetamersPerYear and clamps the total: internodeM * min(v, cap * maxStretch)', () => {
    const sk = stick();
    extend(sk, envWith(), vigOf([10], [0]), NO_MARKERS, { ...ROW, maxMetamersPerYear: [3] }, 7, 1);
    expect(sk.m.length).toBe(4); // n = 3
    expect(sk.m[3]!.p1[1]).toBeCloseTo(1 + 0.5 * Math.min(10, 3 * 2), 9); // 3 m, not 5: no endless rods
  });

  it('a single internode never exceeds maxStretch * internodeM however huge v is', () => {
    const sk = stick();
    extend(sk, envWith(), vigOf([20], [0]), NO_MARKERS, { ...ROW, maxMetamersPerYear: [3], maxStretch: 1.5 }, 7, 1);
    for (const mm of sk.m.slice(1)) {
      expect(Math.hypot(mm.p1[0] - mm.p0[0], mm.p1[1] - mm.p0[1], mm.p1[2] - mm.p0[2]))
        .toBeCloseTo(0.5 * 1.5, 9);
    }
  });

  it('a bud under v = 1 does not grow and stays alive (no retry counter)', () => {
    const sk = stick();
    const rest = extend(sk, envWith(), vigOf([0.99], [0.99]), NO_MARKERS, ROW, 7, 1);
    expect(sk.m.length).toBe(1);
    expect(sk.m[0]!.apicalAlive).toBe(true);
    expect(sk.m[0]!.latAlive).toBe(true);
    expect(sk.m[0]!.main).toBe(-1);
    expect(rest).toBe(NO_MARKERS); // nothing grew, so nothing was killed
  });

  it('steers with xi*V and eta*g from the first internode (apical has no heading rule)', () => {
    const sk = stick();
    extend(sk, envWith([0, 0, 1]), vigOf([1], [0]), NO_MARKERS, ROW, 7, 1);
    const d = sk.m[1]!.dir;
    expect(d[2]).toBeGreaterThan(0.1); // pulled toward V = +Z
    expect(angleDeg([0, 1, 0], d)).toBeCloseTo(Math.atan(0.2) * 180 / Math.PI, 1);
  });

  it('eta < 0 grows UP: g = (0,-1,0) with negative eta adds height', () => {
    const sk = stick();
    sk.m[0]!.dir = [1, 0, 0]; // a horizontal limb
    sk.m[0]!.p1 = [1, 1, 0];
    extend(sk, envWith(), vigOf([1], [0]), NO_MARKERS, { ...ROW, eta: [-0.3, -0.3] }, 7, 1);
    expect(sk.m[1]!.dir[1]).toBeGreaterThan(0.25); // up-curved (an excurrent conifer's order 1)
  });
});

describe('extend - lateral axis: the 1a heading rule', () => {
  it('grows the first lateral metamer along the insertion heading EXACTLY', () => {
    const sk = stick();
    extend(sk, envWith([0, 0, 1], [0, 0, 1]), vigOf([0], [2]), NO_MARKERS, ROW, 7, 2);
    // root dir (0,1,0), root uRef = +X, order 0 -> childOrder 1 -> 60 deg, roll 0.
    const want = lateralBudDir([0, 1, 0], [1, 0, 0], 1, 0, ROW);
    const first = sk.m[1]!;
    expect(sk.m[0]!.lat).toBe(1);
    expect(sk.m[0]!.latAlive).toBe(false);
    expect(first.order).toBe(1);
    expect(first.p0).toEqual([0, 1, 0]);
    for (let k = 0; k < 3; k++) expect(first.dir[k]).toBeCloseTo(want[k]!, 12);
    // V = +Z was offered but the FIRST internode ignored it; the second one took it:
    const second = sk.m[2]!;
    expect(second.dir[2]).toBeGreaterThan(0.1);
    expect(angleDeg(first.dir, second.dir)).toBeGreaterThan(5);
  });

  it('jitter stays within jitterDeg around the heading', () => {
    const sk = stick();
    extend(sk, envWith(), vigOf([0], [1]), NO_MARKERS, { ...ROW, jitterDeg: 8 }, 11, 1);
    const want = lateralBudDir([0, 1, 0], [1, 0, 0], 1, 0, ROW);
    expect(angleDeg(sk.m[1]!.dir, want)).toBeLessThanOrEqual(8 + 1e-6);
  });
});

describe('extend - the whole year', () => {
  it('turn per metamer <= asin(xi + |eta|) + jitterDeg, by construction', () => {
    const sk = stick();
    const row = { ...ROW, xi: 0.25, eta: [-0.25, -0.25], jitterDeg: 5 };
    const env = envWith([1, 0, 0], [0, 0, 1]);
    extend(sk, env, vigOf([4], [3]), NO_MARKERS, row, 21, 1);
    // angle(a, a+b) with |a| = 1, |b| <= xi + |eta| peaks at asin(|b|) (when the sum ends up
    // perpendicular to b); the jitter rotation then adds at most jitterDeg.
    const bound = (Math.asin(0.25 + 0.25) * 180) / Math.PI + 5;
    for (const mm of sk.m) {
      if (mm.parent < 0) continue;
      const isMain = sk.m[mm.parent]!.main === sk.m.indexOf(mm);
      if (isMain) expect(angleDeg(sk.m[mm.parent]!.dir, mm.dir)).toBeLessThanOrEqual(bound + 1e-6);
      // lateral children are the INSERTION (60 deg by row), not a turn - invariant 2's band
      // covers them, and the grown-year test below runs it.
    }
    expect(bound).toBeLessThan(40); // the §6 gate: no turn > 40 deg per node
  });

  it('a grown year passes checkSkeleton (all three invariants, rules on)', () => {
    const sk = stick();
    const row = { ...ROW, jitterDeg: 4, xi: 0.25, eta: [-0.2, -0.1] };
    const env = envWith([0.3, 0.8, 0.2], [-0.4, 0.2, 0.6]);
    extend(sk, env, vigOf([3], [2.4]), NO_MARKERS, row, 42, 5);
    expect(sk.m.length).toBeGreaterThan(4);
    expect(checkSkeleton(sk, { rules: { ...RULES, jitterDeg: 4 } })).toEqual([]);
  });

  it('kills markers only near NEW internodes and never touches the input array', () => {
    const sk = stick();
    const markers = Float32Array.from([
      0, 0.5, 0.1, // beside the OLD segment: old wood does not kill
      0, 1.2, 0.2, // beside the NEW apical segment (0,1,0)-(0,1.5,0): killed
      5, 5, 5, // nowhere near anything
    ]);
    const rest = extend(sk, envWith(), vigOf([1], [0]), markers, ROW, 7, 1);
    expect(rest.length).toBe(6);
    expect(Array.from(rest)).toEqual(Array.from(Float32Array.from([0, 0.5, 0.1, 5, 5, 5]))); // float32 storage
    expect(markers.length).toBe(9); // input untouched
  });

  it('is deterministic and never moves an existing node', () => {
    const build = () => {
      const sk = stick();
      const snap = sk.m.map((mm) => [mm.p0.slice(), mm.p1.slice(), mm.dir.slice()]);
      const row = { ...ROW, jitterDeg: 6 };
      const rest = extend(sk, envWith([0.5, 0.5, 0], [0, 0.5, 0.5]), vigOf([3.2], [2.8]), Float32Array.from([0, 4, 0]), row, 99, 2);
      return { sk, snap, rest };
    };
    const a = build();
    const b = build();
    expect(JSON.stringify(a.sk.m)).toBe(JSON.stringify(b.sk.m));
    expect(Array.from(a.rest)).toEqual(Array.from(b.rest));
    a.sk.m.slice(0, 1).forEach((mm, i) => {
      expect(mm.p0).toEqual(a.snap[i]![0]);
      expect(mm.p1).toEqual(a.snap[i]![1]);
      expect(mm.dir).toEqual(a.snap[i]![2]);
    });
  });
});

describe('2f: negative gravitropism at insertion (uprightHeading)', () => {
  it('a bud on a hanging host slides ALONG the cone: heading respects the down limit, band holds', () => {
    const d30 = 30 * Math.PI / 180;
    const host: Vec3 = [Math.cos(d30), -Math.sin(d30), 0]; // host itself 30 deg below horizontal
    const sk: Skeleton = {
      m: [{
        parent: -1, main: -1, lat: -1, p0: [0, 2, 0], p1: [host[0] * 0.5, 2 + host[1] * 0.5, 0], dir: host,
        order: 0, year: 0, q: 0, v: 0, apicalAlive: false, latAlive: true,
      }],
    };
    const row = { ...ROW, maxDownGrowDeg: 20 };
    extend(sk, envWith(), vigOf([0], [1]), NO_MARKERS, row, 3, 1);
    const lat = sk.m[1]!; // first lateral metamer
    const down = (Math.atan2(-lat.dir[1], Math.hypot(lat.dir[0], lat.dir[2])) * 180) / Math.PI;
    expect(down).toBeLessThanOrEqual(20.5); // planted at or above the limit...
    const ang = (Math.acos(Math.max(-1, Math.min(1, lat.dir[0] * host[0] + lat.dir[1] * host[1] + lat.dir[2] * host[2]))) * 180) / Math.PI;
    expect(ang).toBeGreaterThan(35); // ...WITHOUT breaking the insertion band (70 +/- 6 -> [35, 76])
    expect(ang).toBeLessThan(76);
  });
});
