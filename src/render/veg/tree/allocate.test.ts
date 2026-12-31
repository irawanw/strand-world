/* allocate.test.ts - the two allocation walks pinned by hand: the basipetal q sum (buds' Q +
 * both children's q, leafMass only on a budless CHILDLESS tip), and the acropetal
 * Borchert-Honda split - the buds are the leaves of the allocation tree, so a side without a
 * child metamer receives its share in vBudA/vBudL and the real conservation law is
 * SUM(vBudA) + SUM(vBudL) = alpha * q_root. Also: d = 0 gives both sides 0 (never NaN),
 * lambda = 0 and 1 hand everything to one side, and v_root = alpha * q_root. The three-metamer
 * tree is computed by hand in the test, not by re-running the formula. */
import { describe, expect, it } from 'vitest';
import { allocate, lambdaFor } from './allocate';
import type { LambdaRow } from './allocate';
import type { AllocateRow } from './allocate';
import type { BudEnv } from './budEnv';
import type { Metamer, Skeleton, Vec3 } from './types';

// one lambda for every order, no late switch: the paper-form scalar as a LambdaRow
const lam = (v: number): LambdaRow => ({ byOrder: [v], decurrentFromYear: 999, lateLambda0: v });
const ROW: AllocateRow = { alpha: 0.5, lambda: lam(0.5), leafMass: 0 };

function met(parent: number, order: number, p0: Vec3, p1: Vec3): Metamer {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const l = Math.hypot(dx, dy, dz) || 1;
  return {
    parent, main: -1, lat: -1, p0, p1, dir: [dx / l, dy / l, dz / l],
    order, year: 1, q: 0, v: 0, apicalAlive: true, latAlive: true,
  };
}

/** A BudEnv with hand-set Q (perception is tested in budEnv.test.ts; this stage only reads Q). */
function envOf(qA: number[], qL: number[]): BudEnv {
  const n = qA.length;
  return {
    qA: Float32Array.from(qA),
    qL: Float32Array.from(qL),
    winsA: new Uint32Array(n),
    winsL: new Uint32Array(n),
    vOptA: new Float32Array(3 * n),
    vOptL: new Float32Array(3 * n),
    winners: new Int32Array(0),
  };
}

/** trunk (0) -> leader (1) main, limb (2) lateral - the same tree budEnv.test.ts computes by hand. */
function threeStick(): Skeleton {
  const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
  const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]);
  const d60: Vec3 = [Math.sin(Math.PI / 3), Math.cos(Math.PI / 3), 0];
  const m2 = met(0, 1, [0, 1, 0], [d60[0] * 0.5, 1 + d60[1] * 0.5, 0]);
  m0.main = 1;
  m0.lat = 2;
  return { m: [m0, m1, m2] };
}

describe('allocate - basipetal q', () => {
  it('q[m] = Q_apical + Q_lateral + q[main] + q[lat], by hand', () => {
    const sk = threeStick();
    allocate(sk, envOf([0, 1, 1], [0, 0, 0]), ROW);
    // limb: 1 + 0 + no children = 1; leader: 1; trunk: 0 + 0 + 1 (main) + 1 (lat) = 2.
    expect(sk.m[0]!.q).toBeCloseTo(2, 9);
    expect(sk.m[1]!.q).toBeCloseTo(1, 9);
    expect(sk.m[2]!.q).toBeCloseTo(1, 9);
  });

  it('adds leafMass only where BOTH buds are dead (O2 row, default 0)', () => {
    const m = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    m.apicalAlive = false;
    m.latAlive = false;
    const sk: Skeleton = { m: [m] };
    allocate(sk, envOf([0], [0]), { ...ROW, leafMass: 0.2 });
    expect(sk.m[0]!.q).toBeCloseTo(0.2, 9);
    expect(sk.m[0]!.v).toBeCloseTo(0.1, 9); // alpha * q_root
    allocate(sk, envOf([0], [0]), ROW); // leafMass 0: the plain paper form
    expect(sk.m[0]!.q).toBe(0);

    const live = met(-1, 0, [0, 0, 0], [0, 1, 0]); // apical alive: no leafMass
    const sk2: Skeleton = { m: [live] };
    allocate(sk2, envOf([0], [0]), { ...ROW, leafMass: 0.5 });
    expect(sk2.m[0]!.q).toBe(0);

    const inner = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const kid = met(0, 0, [0, 1, 0], [0, 2, 0]);
    inner.main = 1;
    inner.apicalAlive = false; // the normal case: its buds BECAME the child, it is not a leaf
    inner.latAlive = false;
    const sk3: Skeleton = { m: [inner, kid] };
    allocate(sk3, envOf([0, 0], [0, 0]), { ...ROW, leafMass: 0.2 });
    expect(inner.q).toBe(0); // no leafMass on an inner node, or every internode would collect it
  });
});

describe('allocate - the buds are the leaves of the allocation tree (the 1b bug)', () => {
  it('conservation: SUM(vBudA) + SUM(vBudL) = alpha * q_root when every d > 0', () => {
    const sk = threeStick();
    sk.m[0]!.apicalAlive = false; // the root's buds BECAME m1 and m2
    sk.m[0]!.latAlive = false;
    const vig = allocate(sk, envOf([0, 1, 1], [0, 1, 0.5]), { alpha: 1, lambda: lam(0.5), leafMass: 0 });
    // By hand: q1 = 1 + 1 = 2, q2 = 1 + 0.5 = 1.5, q0 = 3.5; v0 = 3.5;
    // m0: qm = q1 = 2, ql = q2 = 1.5, d = 1.75 -> v1 = 2, v2 = 1.5.
    // m1 (tip, both buds live): qm = qA[1] = 1, ql = qL[1] = 1, d = 1 -> vBudA = vBudL = 1.
    // m2 (tip): qm = 1, ql = 0.5, d = 0.75 -> vBudA = 1, vBudL = 0.5.
    expect(vig.vBudA[1]).toBeCloseTo(1, 6);
    expect(vig.vBudL[1]).toBeCloseTo(1, 6);
    expect(vig.vBudA[2]).toBeCloseTo(1, 6);
    expect(vig.vBudL[2]).toBeCloseTo(0.5, 6);
    const sum = [...vig.vBudA].reduce((s, x) => s + x, 0) + [...vig.vBudL].reduce((s, x) => s + x, 0);
    expect(sum).toBeCloseTo(sk.m[0]!.v, 6); // = alpha * q_root: the paper's conservation law
    expect(vig.vBudA[0]).toBe(0); // the root's own buds are gone: its sides were the children
  });

  it('a single stick hands its vigour to its two buds, not to nonexistent children', () => {
    const sk: Skeleton = { m: [met(-1, 0, [0, 0, 0], [0, 1, 0])] };
    const vig = allocate(sk, envOf([1], [1]), { alpha: 2, lambda: lam(0.6), leafMass: 0 });
    // By hand: q_root = 1 + 1 = 2, v_root = 2 * 2 = 4; d = 0.6*1 + 0.4*1 = 1;
    // vBudA = 4 * 0.6 * 1 / 1 = 2.4, vBudL = 4 * 0.4 * 1 / 1 = 1.6.
    // (The 1b review's prose said 1.2/0.8, which is v_root = 2: it left the lateral bud's Q
    // out of q_root. The lambda ratio 0.6/0.4 and the conservation are as asked.)
    expect(vig.vBudA[0]).toBeCloseTo(2.4, 6);
    expect(vig.vBudL[0]).toBeCloseTo(1.6, 6);
    expect(vig.vBudA[0]! + vig.vBudL[0]!).toBeCloseTo(2 * sk.m[0]!.q, 6);
  });

  it('a mixed metamer splits between the main child q and the live lateral bud q', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]);
    m0.main = 1;
    m0.apicalAlive = false; // its apical bud BECAME m1; the lateral bud is still just a bud
    const sk: Skeleton = { m: [m0, m1] };
    const vig = allocate(sk, envOf([0, 1], [1, 0]), { alpha: 1, lambda: lam(0.5), leafMass: 0 });
    // By hand: q1 = 1, q0 = qL[0] + q1 = 2, v0 = 2; qm = q[1] = 1, ql = qL[0] = 1, d = 1
    // -> m1.v = 2 * 0.5 * 1 / 1 = 1, vBudL[0] = 2 * 0.5 * 1 / 1 = 1.
    expect(sk.m[1]!.v).toBeCloseTo(1, 6);
    expect(vig.vBudL[0]).toBeCloseTo(1, 6);
    expect(vig.vBudA[0]).toBe(0); // the apical side was the child metamer, not a bud
  });
});

describe('allocate - acropetal Borchert-Honda v', () => {
  it('root v = alpha * q_root and the split is the hand-computed half/half', () => {
    const sk = threeStick();
    allocate(sk, envOf([0, 1, 1], [0, 0, 0]), ROW);
    // v_root = 0.5 * 2 = 1; d = 0.5*1 + 0.5*1 = 1; each child: 1 * 0.5 * 1 / 1 = 0.5.
    expect(sk.m[0]!.v).toBeCloseTo(1, 9);
    expect(sk.m[1]!.v).toBeCloseTo(0.5, 9);
    expect(sk.m[2]!.v).toBeCloseTo(0.5, 9);
  });

  it('d = 0 (both sides in shade) gives BOTH children 0, never NaN', () => {
    const sk = threeStick();
    allocate(sk, envOf([0, 0, 0], [0, 0, 0]), ROW);
    for (const mm of sk.m) {
      expect(mm.v).toBe(0);
      expect(Number.isFinite(mm.v)).toBe(true);
    }
  });

  it('lambda = 1 gives the lateral 0, lambda = 0 gives the apical 0', () => {
    const sk1 = threeStick();
    allocate(sk1, envOf([0, 1, 1], [0, 0, 0]), { ...ROW, lambda: lam(1) });
    expect(sk1.m[1]!.v).toBeCloseTo(sk1.m[0]!.v, 9); // the apical side takes everything
    expect(sk1.m[2]!.v).toBe(0);

    const sk0 = threeStick();
    allocate(sk0, envOf([0, 1, 1], [0, 0, 0]), { ...ROW, lambda: lam(0) });
    expect(sk0.m[1]!.v).toBe(0);
    expect(sk0.m[2]!.v).toBeCloseTo(sk0.m[0]!.v, 9); // the lateral takes over (a re-leader)
  });

  it('sum of children v = parent v at every d > 0 node, and one child takes it all', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]);
    const m2 = met(1, 0, [0, 2, 0], [0, 3, 0]);
    const m3 = met(1, 1, [0, 2, 0], [0.5, 2.5, 0]);
    const m4 = met(2, 1, [0, 3, 0], [0.5, 3.5, 0]);
    m0.main = 1;
    m1.main = 2;
    m1.lat = 3;
    m2.lat = 4; // m2 has NO main child...
    m2.apicalAlive = false; // ...and its apical bud is dead: the lateral child takes it all
    const sk: Skeleton = { m: [m0, m1, m2, m3, m4] };
    allocate(sk, envOf([0, 0.2, 0.5, 0.3, 0.1], [0, 0, 0, 0, 0]), ROW);
    expect(sk.m[0]!.v).toBeCloseTo(0.5 * sk.m[0]!.q, 9);
    for (const p of [sk.m[0]!, sk.m[1]!, sk.m[2]!]) {
      const kids = [p.main, p.lat].filter((c) => c >= 0);
      const sum = kids.reduce((s, c) => s + sk.m[c]!.v, 0);
      expect(sum).toBeCloseTo(p.v, 9);
    }
    // m2's single lateral child takes m2's vigour whole: q4 = 0.1, q2 = 0.5 + 0.1 = 0.6
    expect(sk.m[4]!.v).toBeCloseTo(sk.m[2]!.v, 6); // env.qA is float32, so sums carry ~1e-8
    expect(sk.m[2]!.q).toBeCloseTo(0.6, 6);
  });

  it('never touches geometry and is idempotent for the same inputs', () => {
    const sk = threeStick();
    const env = envOf([0.5, 1, 1], [0.25, 0, 0.5]);
    const snap = sk.m.map((mm) => [mm.p0.slice(), mm.p1.slice(), mm.dir.slice()]);
    allocate(sk, env, ROW);
    const first = sk.m.map((mm) => [mm.q, mm.v]);
    allocate(sk, env, ROW); // q is recomputed from env, not accumulated
    expect(sk.m.map((mm) => [mm.q, mm.v])).toEqual(first);
    sk.m.forEach((mm, i) => {
      expect(mm.p0).toEqual(snap[i]![0]);
      expect(mm.p1).toEqual(snap[i]![1]);
      expect(mm.dir).toEqual(snap[i]![2]);
    });
  });
});

describe('lambdaFor (OAK3-2d young-leader switch)', () => {
  const L: LambdaRow = { byOrder: [0.7, 0.55, 0.5, 0.48], decurrentFromYear: 12, lateLambda0: 0.55 };
  it('serves byOrder per order, clamped to the last entry', () => {
    expect(lambdaFor(L, 0, 1)).toBe(0.7); // strong leader while young
    expect(lambdaFor(L, 1, 1)).toBe(0.55);
    expect(lambdaFor(L, 3, 5)).toBe(0.48);
    expect(lambdaFor(L, 9, 5)).toBe(0.48); // order 9 clamps to the last entry
  });
  it('relaxes the trunk (order 0) from decurrentFromYear, laterals unchanged', () => {
    expect(lambdaFor(L, 0, 11)).toBe(0.7); // still a strict leader the year before
    expect(lambdaFor(L, 0, 12)).toBe(0.55); // the switch: crown spreads
    expect(lambdaFor(L, 1, 12)).toBe(0.55); // order 1 was already 0.55, unaffected by the switch
    expect(lambdaFor(L, 2, 18)).toBe(0.5);
  });
});
