/* types.test.ts - the three data-contract invariants must actually reject what they promise
 * (docs/arch/TREE_ARCH.md §2): tufts/hubs and parallel duplicate tubes are unrepresentable,
 * lateral insertion is bounded, and the index order makes every pass one walk. The rejection
 * cases are the measured defect shapes: the 0-degree slab child running up the trunk's
 * continuation, a first internode too short to clear r_parent + r_child, and a node two
 * parents claim at once. */
import { describe, expect, it } from 'vitest';
import {
  angleBetweenDeg,
  checkInvariant1,
  checkInvariant3,
  checkSkeleton,
  distPointSegSq,
} from './types';
import type { Metamer, Radii, Skeleton, SkeletonRules, Vec3 } from './types';

/** A metamer whose dir is derived from p0 -> p1, so hand-built trees satisfy the basics. */
function met(parent: number, order: number, p0: Vec3, p1: Vec3): Metamer {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const l = Math.hypot(dx, dy, dz) || 1;
  return {
    parent, main: -1, lat: -1, p0, p1, dir: [dx / l, dy / l, dz / l],
    order, year: 1, q: 0, v: 0, apicalAlive: true, latAlive: true,
  };
}

const RULES: SkeletonRules = { branchAngleDeg: [70, 60], minInsertionDeg: [20, 35], jitterDeg: 8 };
const RADII: Radii = { r: Float32Array.from([0.2, 0.2, 0.15]) };

const D60: Vec3 = [Math.sin(Math.PI / 3), Math.cos(Math.PI / 3), 0]; // 60 deg off +Y

/** trunk (0) + apical continuation (1) + one legal lateral axis (2) off the trunk's top.
 * The lateral starts exactly at the node (p0 = the parent's p1) and its first internode is
 * 0.5 m long, so its p1 clears the continuation by 0.5*sin(60) = 0.433 >= r0 + r2 = 0.35. */
function trunkWithLimb(): Skeleton {
  const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
  const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]);
  const p0: Vec3 = [0, 1, 0]; // the axillary bud sits at the node
  const p1: Vec3 = [D60[0] * 0.5, 1 + D60[1] * 0.5, 0];
  const m2 = met(0, 1, p0, p1);
  m0.main = 1;
  m0.lat = 2;
  return { m: [m0, m1, m2] };
}

describe('checkSkeleton basics', () => {
  it('accepts a hand-built trunk + apical + lateral tree', () => {
    expect(checkSkeleton(trunkWithLimb(), { rules: RULES, radii: RADII })).toEqual([]);
  });

  it('rejects an empty skeleton and a skeleton with two roots', () => {
    expect(checkSkeleton({ m: [] })).toEqual(['skeleton is empty: a tree has a root metamer']);
    const sk = trunkWithLimb();
    sk.m[2]!.parent = -1;
    sk.m[0]!.lat = -1;
    expect(checkSkeleton(sk).some((v) => v.includes('2 roots, want exactly 1'))).toBe(true);
  });

  it('rejects a zero-length internode and a non-unit dir', () => {
    const sk = trunkWithLimb();
    sk.m[1]!.p1 = [0, 1, 0];
    expect(checkSkeleton(sk).some((v) => v.includes('zero-length'))).toBe(true);

    const sk2 = trunkWithLimb();
    sk2.m[1]!.dir = [0, 2, 0];
    expect(checkSkeleton(sk2).some((v) => v === '1: dir is not unit')).toBe(true);
  });

  it('rejects a child that does not start at its parent tip (buds sit at the node)', () => {
    const sk = trunkWithLimb();
    sk.m[1]!.p0 = [0.1, 1, 0];
    sk.m[1]!.p1 = [0.1, 2, 0];
    expect(checkSkeleton(sk).some((v) => v.includes('apical child of 0 does not start at its p1'))).toBe(true);

    const sk2 = trunkWithLimb();
    sk2.m[2]!.p0 = [0.433, 1.25, 0]; // mid-run insertion: not where the axillary bud is
    sk2.m[2]!.p1 = [0.433 + D60[0] * 0.5, 1.25 + D60[1] * 0.5, 0];
    expect(checkSkeleton(sk2).some((v) => v.includes('lateral child of 0 does not start at its p1'))).toBe(true);
  });

  it('rejects a radii array whose length is not the metamer count', () => {
    const sk = trunkWithLimb();
    expect(checkSkeleton(sk, { radii: { r: new Float32Array(2) } }).some((v) => v.includes('radii length 2'))).toBe(true);
  });
});

describe('invariant 1 - one apical, at most one lateral, order arithmetic', () => {
  it('requires a lateral child order to be parent.order + 1', () => {
    const sk = trunkWithLimb();
    sk.m[2]!.order = 0;
    expect(checkInvariant1(sk)).toContain('0: lat child 2 has order 0, want 1');
  });

  it('rejects two parents claiming one child (a hub is unrepresentable)', () => {
    const sk = trunkWithLimb();
    sk.m[1]!.lat = 2; // node 1 also claims node 2, but node 2's parent is 0
    expect(checkInvariant1(sk)).toContain('1: lat child 2 has parent 0, not 1');
  });

  it('rejects main and lat being the same metamer', () => {
    const sk = trunkWithLimb();
    sk.m[0]!.lat = 1;
    expect(checkInvariant1(sk).some((s) => s.includes('same metamer'))).toBe(true);
  });

  it('rejects an orphan: a parent pointer nobody answers', () => {
    const sk = trunkWithLimb();
    sk.m[0]!.lat = -1; // node 2 still says parent 0, but 0 no longer lists it
    expect(checkInvariant1(sk)).toContain('2: parent 0 does not list it as main or lat');
  });
});

describe('invariant 2 - bounded lateral insertion', () => {
  it('rejects the slab: a lateral leaving at 0 deg and running up the trunk axis', () => {
    const sk = trunkWithLimb();
    sk.m[2]!.p1 = [0, 1.6, 0]; // straight up from the node, along the continuation
    sk.m[2]!.dir = [0, 1, 0];
    const v = checkSkeleton(sk, { rules: RULES, radii: RADII });
    expect(v.some((s) => s.includes('under minInsertion 35'))).toBe(true);
    expect(v.some((s) => s.includes('outside 60 +/- 8'))).toBe(true);
    expect(v.some((s) => s.includes("its p1 runs along 0's continuation"))).toBe(true);
  });

  it('rejects a legal-angle lateral whose first internode stays inside r_parent + r_child', () => {
    const sk = trunkWithLimb();
    sk.m[2]!.p1 = [D60[0] * 0.3, 1 + D60[1] * 0.3, 0]; // p1 sits 0.26 m off the axis, need 0.35
    sk.m[2]!.dir = [D60[0], D60[1], 0];
    const v = checkSkeleton(sk, { rules: RULES, radii: RADII });
    expect(v.filter((s) => s.includes('runs along')).length).toBe(1);
    expect(v[0]).toContain('0.260');
    expect(v.filter((s) => !s.includes('runs along'))).toEqual([]); // the angle itself is legal
  });

  it('accepts the band edges and skips the continuation clause without radii', () => {
    const sk = trunkWithLimb();
    const th = (60 + RULES.jitterDeg) * (Math.PI / 180); // exactly at the band edge
    const d: Vec3 = [Math.sin(th), Math.cos(th), 0];
    sk.m[2]!.p1 = [d[0] * 0.5, 1 + d[1] * 0.5, 0]; // 0.5 m out: clears r0 + r2 = 0.35
    sk.m[2]!.dir = d;
    expect(checkSkeleton(sk, { rules: RULES, radii: RADII })).toEqual([]);
    sk.m[2]!.p1 = [d[0] * 0.2, 1 + d[1] * 0.2, 0]; // short first internode: p1 hugs the axis
    expect(checkSkeleton(sk, { rules: RULES, radii: RADII }).some((s) => s.includes('runs along'))).toBe(true);
    expect(checkSkeleton(sk, { rules: RULES })).toEqual([]); // without radii the clause cannot run
  });
});

describe('invariant 3 - parent < index', () => {
  it('rejects a parent that is not younger than its child', () => {
    const sk = trunkWithLimb();
    sk.m[1]!.parent = 2;
    expect(checkInvariant3(sk)).toContain('1: parent 2 is not < 1');
  });

  it('rejects a child index that is not greater than the parent', () => {
    const sk = trunkWithLimb();
    sk.m[1]!.lat = 0; // an elder child: would break the single backward pass
    expect(checkInvariant3(sk)).toContain('1: lat child 0 is not > 1');
  });
});

describe('geometry helpers', () => {
  it('distPointSegSq: inside projection, beyond the end, and a degenerate segment', () => {
    const a: Vec3 = [0, 0, 0], b: Vec3 = [0, 1, 0];
    expect(distPointSegSq(1, 0.5, 0, a, b)).toBeCloseTo(1, 12);
    expect(distPointSegSq(0, 2, 0, a, b)).toBeCloseTo(1, 12); // clamps to the node
    expect(distPointSegSq(1, 0, 0, a, a)).toBeCloseTo(1, 12);
  });

  it('angleBetweenDeg: 0, 90, 180 and scale independence', () => {
    expect(angleBetweenDeg([0, 1, 0], [0, 5, 0])).toBeCloseTo(0, 9);
    expect(angleBetweenDeg([0, 1, 0], [1, 0, 0])).toBeCloseTo(90, 9);
    expect(angleBetweenDeg([0, 1, 0], [0, -3, 0])).toBeCloseTo(180, 9);
  });
});
