/* bend.test.ts - OAK3-2e pins for gravity bending (Stava 2014): a horizontal weighted
 * cantilever bends DOWN, a vertical trunk does not bend, children stay attached, and the
 * stage is rigid (internode lengths preserved) and switchable. */
import { describe, expect, it } from 'vitest';
import { bendGravity } from './bend';
import type { BendRow } from './bend';
import type { Metamer, Radii, Skeleton, Vec3 } from './types';

const ROW: BendRow = { gravityBendingStrength: 0.02, tipRadiusM: 0.02, ageStiffen: 0, maxJointBendDeg: 180, maxDroopDeg: 90, postureCorrectDegPerYear: 0 };

function mm(partial: Partial<Metamer> & { p0: Vec3; p1: Vec3; order: number }): Metamer {
  const dx = partial.p1[0] - partial.p0[0];
  const dy = partial.p1[1] - partial.p0[1];
  const dz = partial.p1[2] - partial.p0[2];
  const l = Math.hypot(dx, dy, dz) || 1;
  return {
    parent: -1, main: -1, lat: -1, dir: [dx / l, dy / l, dz / l], year: 1, q: 0, v: 0,
    apicalAlive: true, latAlive: true, ...partial,
  } as Metamer;
}

/** A 5-internode horizontal cantilever along +X on a short vertical trunk stub. */
function cantilever(): Skeleton {
  const m: Metamer[] = [mm({ p0: [0, 0, 0], p1: [0, 1, 0], order: 0 })];
  for (let k = 1; k <= 5; k++) {
    const node = mm({ p0: [k - 1, 1, 0], p1: [k, 1, 0], order: 1, parent: k - 1 });
    if (k === 1) m[0]!.lat = 1; else m[k - 1]!.main = k;
    m.push(node);
  }
  return { m };
}

function flatRadii(n: number, r: number): Radii {
  return { r: new Float32Array(n).fill(r) };
}

describe('bendGravity (Stava 2014 gravity bending)', () => {
  it('bends a horizontal weighted cantilever DOWN', () => {
    const sk = cantilever();
    const tipY = sk.m[5]!.p1[1];
    const applied = bendGravity(sk, flatRadii(sk.m.length, 0.02), ROW);
    expect(applied).toBeGreaterThan(0);
    expect(sk.m[5]!.p1[1]).toBeLessThan(tipY);
    // and it keeps bending down year after year
    bendGravity(sk, flatRadii(sk.m.length, 0.02), ROW);
    bendGravity(sk, flatRadii(sk.m.length, 0.02), ROW);
    expect(sk.m[5]!.p1[1]).toBeLessThan(tipY);
  });

  it('does not bend a vertical trunk (its weight sits above the joint)', () => {
    const m: Metamer[] = [];
    let y = 0;
    for (let i = 0; i < 6; i++) {
      m.push(mm({ p0: [0, y, 0], p1: [0, y + 1, 0], order: 0, parent: i - 1 }));
      if (i > 0) m[i - 1]!.main = i;
      y += 1;
    }
    const before = m.map((n) => [...n.p1] as Vec3);
    bendGravity({ m }, flatRadii(m.length, 0.02), ROW);
    for (let i = 0; i < m.length; i++) expect(m[i]!.p1).toEqual(before[i]);
  });

  it('keeps every child attached (p0 === parent.p1) and lengths rigid', () => {
    const sk = cantilever();
    const lens = sk.m.map((n) => Math.hypot(n.p1[0] - n.p0[0], n.p1[1] - n.p0[1], n.p1[2] - n.p0[2]));
    for (let y = 0; y < 4; y++) bendGravity(sk, flatRadii(sk.m.length, 0.02), { ...ROW, gravityBendingStrength: 0.2 });
    for (const n of sk.m) {
      if (n.parent < 0) continue;
      const p = sk.m[n.parent]!;
      const d = Math.hypot(n.p0[0] - p.p1[0], n.p0[1] - p.p1[1], n.p0[2] - p.p1[2]);
      expect(d).toBeLessThan(1e-5);
    }
    sk.m.forEach((n, i) => {
      const l = Math.hypot(n.p1[0] - n.p0[0], n.p1[1] - n.p0[1], n.p1[2] - n.p0[2]);
      expect(Math.abs(l - lens[i]!)).toBeLessThan(1e-5);
      const dl = Math.hypot(n.dir[0], n.dir[1], n.dir[2]);
      expect(Math.abs(dl - 1)).toBeLessThan(1e-6);
    });
  });

  it('thick joints resist: the same limb bends far less with a thick r (stiffness r^3)', () => {
    const a = cantilever();
    const b = cantilever();
    bendGravity(a, flatRadii(a.m.length, 0.02), ROW);
    bendGravity(b, flatRadii(b.m.length, 0.1), ROW);
    const dropA = 1 - a.m[5]!.p1[1];
    const dropB = 1 - b.m[5]!.p1[1];
    expect(dropA).toBeGreaterThan(dropB * 5);
  });

  it('is off when gravityBendingStrength <= 0 (rows keep the old behaviour)', () => {
    const sk = cantilever();
    const snap = sk.m.map((n) => [...n.p1] as Vec3);
    expect(bendGravity(sk, flatRadii(sk.m.length, 0.02), { ...ROW, gravityBendingStrength: 0 })).toBe(0);
    sk.m.forEach((n, i) => expect(n.p1).toEqual(snap[i]));
  });
});

describe('2f: lignification + hanging has no torque', () => {
  it('a strand hanging below its joint has no lever left and stops bending', () => {
    // joint at (0,0,0), subtree straight DOWN: mass below the pivot, XZ lever 0.
    const m: Metamer[] = [
      mm({ p0: [0, 1, 0], p1: [0, 0, 0], dir: [0, -1, 0], order: 1 }),
      mm({ p0: [0, 0, 0], p1: [0, -1, 0], dir: [0, -1, 0], order: 1, parent: 0, main: -1 }),
    ];
    m[0]!.main = 1;
    const snap = [...m[1]!.p1];
    expect(bendGravity({ m }, flatRadii(2, 0.02), ROW)).toBe(0);
    expect(m[1]!.p1).toEqual(snap);
  });

  it('old joints resist (EI grows with age) and every joint SETS at maxJointBendDeg', () => {
    const young = cantilever();
    const old = cantilever();
    for (const n of old.m) n.year = -40; // 40-year-old wood at year 0
    const row: BendRow = { ...ROW, ageStiffen: 0.2, maxJointBendDeg: 4 };
    bendGravity(young, flatRadii(young.m.length, 0.02), row, 0);
    bendGravity(old, flatRadii(old.m.length, 0.02), row, 0);
    expect(young.m[3]!.p1[1]).toBeLessThan(old.m[3]!.p1[1]); // old wood barely moves
    // lifetime cap: bend the young cantilever every year until it sets
    let prev = Infinity;
    for (let y = 1; y <= 60; y++) {
      bendGravity(young, flatRadii(young.m.length, 0.02), { ...row, gravityBendingStrength: 5 }, y);
      prev = young.m[5]!.p1[1];
    }
    for (const n of young.m) expect(n.bent ?? 0).toBeLessThanOrEqual((4 * Math.PI) / 180 + 1e-6);
    expect(Number.isFinite(prev)).toBe(true);
  });

  it('posture stop: a subtree already pointing deep below horizontal stops rotating', () => {
    const sk = cantilever();
    // hang the tip straight down: downMax propagates up the whole chain.
    const tip = sk.m[sk.m.length - 1]!;
    tip.dir = [0, -1, 0];
    tip.p1 = [tip.p0[0], tip.p0[1] - 0.5, tip.p0[2]];
    const loose = { ...ROW, maxDroopDeg: 90 };
    const set = { ...ROW, maxDroopDeg: 30 };
    expect(bendGravity(cantileverHang(), flatRadii(6, 0.02), loose)).toBeGreaterThan(0); // torque exists...
    expect(bendGravity(cantileverHang(), flatRadii(6, 0.02), set)).toBe(0); // ...posture set
  });
});

function cantileverHang(): Skeleton {
  const sk = cantilever();
  const tip = sk.m[sk.m.length - 1]!;
  tip.dir = [0, -1, 0];
  tip.p1 = [tip.p0[0], tip.p0[1] - 0.5, tip.p0[2]];
  return sk;
}

describe('3 posture control (reaction wood, OAK3-3)', () => {
  const PROW: BendRow = { ...ROW, gravityBendingStrength: 0.0001, tipRadiusM: 0.001, postureCorrectDegPerYear: 1.5 };

  function leaningBole(): Skeleton {
    const m: Metamer[] = [
      { parent: -1, main: 1, lat: -1, p0: [0, 0, 0], p1: [0, 1, 0], dir: [0, 1, 0], order: 0, year: 0, q: 1, v: 1, apicalAlive: true, latAlive: false },
      { parent: 0, main: 2, lat: 3, p0: [0, 1, 0], p1: [0.1, 2, 0], dir: [0.0995, 0.995, 0], order: 0, year: 1, q: 1, v: 1, apicalAlive: true, latAlive: false },
      { parent: 1, main: -1, lat: -1, p0: [0.1, 2, 0], p1: [0.2, 3, 0], dir: [0.0995, 0.995, 0], order: 0, year: 2, q: 1, v: 1, apicalAlive: true, latAlive: false },
      { parent: 1, main: -1, lat: -1, p0: [0.1, 2, 0], p1: [1.1, 2, 0], dir: [1, 0, 0], order: 1, year: 2, q: 1, v: 1, apicalAlive: true, latAlive: false },
    ];
    return { m };
  }

  it('a leaning bole joint straightens by the row rate, toward vertical', () => {
    const sk = leaningBole();
    const before = Math.atan2(0.0995, 0.995);
    bendGravity(sk, flatRadii(sk.m.length, 0.02), PROW, 3);
    const after = Math.atan2(sk.m[1]!.dir[0], sk.m[1]!.dir[1]);
    expect(after).toBeLessThan(before);
    expect(before - after).toBeCloseTo((1.5 * Math.PI) / 180, 2);
    expect(sk.m[1]!.p1[1]).toBeGreaterThan(2); // p1 rose: the segment straightened
  });

  it('the hinge keeps the subtree pose and the attachment exact', () => {
    const sk = leaningBole();
    bendGravity(sk, flatRadii(sk.m.length, 0.02), PROW, 3);
    expect(sk.m[2]!.dir[1]).toBeCloseTo(0.995, 3); // carried wood keeps its world pose
    const dx = sk.m[2]!.p0[0] - sk.m[1]!.p1[0];
    const dy = sk.m[2]!.p0[1] - sk.m[1]!.p1[1];
    const dz = sk.m[2]!.p0[2] - sk.m[1]!.p1[2];
    expect(Math.hypot(dx, dy, dz)).toBeLessThan(1e-9); // attach survives the hinge translation
    expect(sk.m[3]!.p0[0]).toBeCloseTo(sk.m[1]!.p1[0], 9);
  });

  it('rate 0 changes nothing beyond gravity (regression pin)', () => {
    const sk = leaningBole();
    bendGravity(sk, flatRadii(sk.m.length, 0.02), { ...PROW, postureCorrectDegPerYear: 0 }, 3);
    expect(Math.atan2(sk.m[1]!.dir[0], sk.m[1]!.dir[1])).toBeCloseTo(Math.atan2(0.0995, 0.995), 3);
  });
});
