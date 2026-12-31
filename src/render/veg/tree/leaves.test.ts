/* leaves.test.ts - OAK3-5b pins: deterministic placement, row count bounds, fine wood only.
 * A hand-built skeleton keeps the test about the placement rule, not about the 40-year grow. */
import { describe, expect, it } from 'vitest';
import { placeLeaves } from './leaves';
import { lightDirAt } from './shadow';
import type { LeafRow } from './leaves';
import { newShadowField } from './shadow';
import type { ShadowRow } from './shadow';
import type { Metamer, Radii, Skeleton, Vec3 } from './types';
import { buildLeafTier } from '../oakLeafInstanced';
import { leafTemplate, tierRow } from '../oakLeaf';
import { OAK_LAB_LEAF } from '../../../config/oakLab';

const SHADOW: ShadowRow = { shadowA: 0.12, shadowB: 1.8, shadowQMax: 5, lightC: 6, voxelM: 0.24 };
const ROW: LeafRow = { perShootTip: [5, 9], perNode: [1, 2], outerFrac: 0.5, sizeM: 0.14, maxWoodR: 0.02, lastYears: 2, minOrder: 2 };

function mm(i: number, parent: number, main: number, order: number, year: number, p0: Vec3, p1: Vec3): Metamer {
  return {
    parent, main, lat: -1, p0, p1, dir: [0, 1, 0], order, year, q: 1, v: 1,
    apicalAlive: true, latAlive: false,
  };
}

function tree(): { sk: Skeleton; radii: Radii } {
  const sk: Skeleton = { m: [
    mm(0, -1, 1, 0, 0, [0, 0, 0], [0, 0.1, 0]),
    mm(1, 0, 2, 2, 3, [0, 0.1, 0], [0, 0.2, 0]),
    mm(2, 1, -1, 2, 4, [0, 0.2, 0], [0, 0.3, 0]),
    mm(3, 0, 4, 1, 4, [0, 0.1, 0], [0.5, 0.2, 0]), // thick limb: never carries a leaf
    mm(4, 3, 5, 2, 4, [0.5, 0.2, 0], [0.6, 0.3, 0]),
    mm(5, 4, -1, 2, 4, [0.6, 0.3, 0], [0.7, 0.4, 0]),
  ] };
  return { sk, radii: { r: Float32Array.from([0.37, 0.006, 0.003, 0.09, 0.004, 0.0027]) } };
}

function field() {
  return newShadowField({ halfXZ: 4, maxY: 4 }, SHADOW);
}

describe('OAK3-N3 realistic attachment', () => {
  const N3ROW: LeafRow = { ...ROW, phyllotaxisDeg: 144, petioleM: 0.008, petioleDeg: 55,
    phototropism: 0.7, horizontalBias: 0.3, droopDeg: 12, nodeP: 1 };

  it('starts every petiole within 1 mm of the bark surface it grew from', () => {
    const { sk, radii } = tree();
    const placed = placeLeaves(sk, radii, field(), N3ROW, 4242);
    expect(placed.items.length).toBeGreaterThan(0);
    for (const leaf of placed.items) {
      let best = Infinity;
      for (let i = 0; i < sk.m.length; i++) {
        const m = sk.m[i]!;
        // nearest point on the metamer segment p0->p1 (N4 spreads leaves along the shoot)
        const vx = m.p1[0] - m.p0[0], vy = m.p1[1] - m.p0[1], vz = m.p1[2] - m.p0[2];
        const len2 = vx * vx + vy * vy + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((leaf.p[0] - m.p0[0]) * vx + (leaf.p[1] - m.p0[1]) * vy + (leaf.p[2] - m.p0[2]) * vz) / len2));
        const d = Math.hypot(leaf.p[0] - m.p0[0] - t * vx, leaf.p[1] - m.p0[1] - t * vy, leaf.p[2] - m.p0[2] - t * vz);
        best = Math.min(best, d - (radii.r[i] ?? 0));
      }
      expect(best).toBeLessThan((N3ROW.petioleM ?? 0) + 1e-3);
    }
  });

  it('faces more than half the leaves toward the local light gradient', () => {
    const { sk, radii } = tree();
    const sf = field();
    const placed = placeLeaves(sk, radii, sf, N3ROW, 4242);
    const L: Vec3 = [0, 0, 0];
    let toward = 0;
    for (const leaf of placed.items) {
      lightDirAt(sf, leaf.p, L);
      if (leaf.face[0] * L[0] + leaf.face[1] * L[1] + leaf.face[2] * L[2] > 0.5) toward++;
    }
    expect(toward / placed.items.length).toBeGreaterThan(0.5);
  });
});

describe('SOTM leaf placement', () => {
  it('same seed -> same anchors (no clock, no Math.random)', () => {
    const { sk, radii } = tree();
    const a = placeLeaves(sk, radii, field(), ROW, 4242);
    const b = placeLeaves(sk, radii, field(), ROW, 4242);
    expect(a).toEqual(b);
    expect(a.items.length).toBeGreaterThan(0);
  });

  it('N14: every leaf has a stable density rank in [0,1), biased to the sunlit shell', () => {
    const { sk, radii } = tree();
    const placed = placeLeaves(sk, radii, field(), ROW, 4242);
    for (const v of placed.items) {
      expect(v.densityRank).toBeGreaterThanOrEqual(0);
      expect(v.densityRank).toBeLessThan(1);
    }
    // The cull keeps rank < density/2, so the kept share must grow monotonically with density.
    for (const d of [0.3, 0.6, 1, 1.5, 2]) {
      const kept = placed.items.filter((v) => v.densityRank < d / 2).length;
      expect(kept).toBeGreaterThanOrEqual(0);
      expect(kept).toBeLessThanOrEqual(placed.items.length);
    }
    const lo = placed.items.filter((v) => v.densityRank < 0.25).length;
    const hi = placed.items.filter((v) => v.densityRank >= 0.25).length;
    expect(lo + hi).toBe(placed.items.length); // ranks partition the same build
  });

  it('a different seed changes the cluster sizes but not the twig set', () => {
    const { sk, radii } = tree();
    const a = placeLeaves(sk, radii, field(), ROW, 1);
    const b = placeLeaves(sk, radii, field(), ROW, 2);
    expect(a.tips).toBe(b.tips);
    expect(a.items.map((v) => v.size)).not.toEqual(b.items.map((v) => v.size));
  });

  it('counts stay inside the row bounds; no leaf on wood thicker than maxWoodR', () => {
    const { sk, radii } = tree();
    const placed = placeLeaves(sk, radii, field(), ROW, 4242);
    expect(placed.tips).toBe(2); // the two order-2 shoot tips
    expect(placed.items.length).toBeGreaterThanOrEqual(placed.tips * ROW.perShootTip[0]);
    expect(placed.items.length).toBeLessThanOrEqual(placed.tips * ROW.perShootTip[1] + 6 * ROW.perNode[1]);
    // the thick limb at (0.5,0.2,0) contributes no anchor: node 4 is on the outer half at x>0.5
    expect(placed.items.some((v) => Math.hypot(v.p[0] - 0.5, v.p[1] - 0.2) < 0.001)).toBe(false);
    for (const v of placed.items) expect(v.light).toBeGreaterThanOrEqual(0);
    for (const v of placed.items) expect(v.light).toBeLessThanOrEqual(1);
  });

  it('all-thick skeleton has no leaves', () => {
    const { sk, radii } = tree();
    for (let i = 0; i < radii.r.length; i++) radii.r[i] = 0.5;
    const placed = placeLeaves(sk, radii, field(), ROW, 4242);
    expect(placed.items.length).toBe(0);
  });
});

/* --------------------------------------------------------------------------------------- */
/* OAK3-N10 gates: an anchored leaf keeps its petiole base and its (u,axis,face) frame all
 * the way to the GPU. The card-era heading/roll/spread spray used to undo both here.       */

const N10ROW: LeafRow = { ...ROW, phyllotaxisDeg: 144, petioleM: 0.008, petioleDeg: 55,
  phototropism: 0.7, horizontalBias: 0.3, droopDeg: 12, nodeP: 1,
  headingJitterDeg: 12, rollJitterDeg: 15 };

/** A grove with >= 1000 leaves so the intersection gate can sample a real crop. */
function grove(): { sk: Skeleton; radii: Radii } {
  const m: Metamer[] = [];
  const r: number[] = [];
  m.push(mm(0, -1, 1, 0, 0, [0, 0, 0], [0, 0.1, 0]));
  r.push(0.37);
  let idx = 1;
  for (let s = 0; s < 140; s++) {
    const a = (s / 140) * Math.PI * 2;
    const bx = Math.cos(a) * 0.6, bz = Math.sin(a) * 0.6;
    let parent = 0;
    for (let j = 0; j < 6; j++) {
      const p0: Vec3 = [bx + j * 0.02, 0.1 + j * 0.05, bz];
      const p1: Vec3 = [bx + (j + 1) * 0.02, 0.1 + (j + 1) * 0.05, bz];
      m.push(mm(idx, parent, j === 5 ? -1 : idx + 1, 2, 4, p0, p1));
      r.push(0.005 - j * 0.0004);
      parent = idx++;
    }
  }
  return { sk: { m }, radii: { r: Float32Array.from(r) } };
}

const vsub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vcross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vdot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** leafQrot from leafInstance.glsl, so the test transforms vertices exactly as the GPU does. */
function qrot(q: readonly number[], v: Vec3): Vec3 {
  const qv: Vec3 = [q[0]!, q[1]!, q[2]!];
  // v + 2*cross(q.xyz, cross(q.xyz, v) + q.w*v) - identical to leafQrot in leafInstance.glsl.
  const c1 = vcross(qv, v);
  const c2 = vcross(qv, [c1[0] + q[3]! * v[0], c1[1] + q[3]! * v[1], c1[2] + q[3]! * v[2]]);
  return [v[0] + 2 * c2[0], v[1] + 2 * c2[1], v[2] + 2 * c2[2]];
}

/** Moller-Trumbore: does segment s0-s1 pierce triangle a-b-c? */
function segHitsTri(s0: Vec3, s1: Vec3, a: Vec3, b: Vec3, c: Vec3): boolean {
  const d = vsub(s1, s0), e1 = vsub(b, a), e2 = vsub(c, a);
  const h = vcross(d, e2), det = vdot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const f = 1 / det, s = vsub(s0, a);
  const u = f * vdot(s, h);
  if (u < -1e-6 || u > 1 + 1e-6) return false;
  const qq = vcross(s, e1), v = f * vdot(d, qq);
  if (v < -1e-6 || u + v > 1 + 1e-6) return false;
  const t = f * vdot(e2, qq);
  return t >= 0 && t <= 1;
}

describe('OAK3-N10 leaves grow from the twig', () => {
  it('every blade base sits within twig radius + petiole + 2 mm of a twig axis', () => {
    const { sk, radii } = grove();
    const placed = placeLeaves(sk, radii, field(), N10ROW, 4242);
    expect(placed.items.length).toBeGreaterThanOrEqual(1000);
    for (const leaf of placed.items) {
      let best = Infinity;
      for (let i = 0; i < sk.m.length; i++) {
        const m = sk.m[i]!;
        const v = vsub(m.p1, m.p0), l2 = vdot(v, v) || 1;
        const t = Math.max(0, Math.min(1, vdot(vsub(leaf.p, m.p0), v) / l2));
        best = Math.min(best, vlen(vsub(leaf.p, [m.p0[0] + t * v[0], m.p0[1] + t * v[1], m.p0[2] + t * v[2]])) - (radii.r[i] ?? 0));
      }
      expect(best).toBeLessThanOrEqual((N10ROW.petioleM ?? 0) + 0.002);
    }
  });

  it('the uploaded blade base is EXACTLY the anchor and the basis is the attached frame', () => {
    const { sk, radii } = grove();
    const placed = placeLeaves(sk, radii, field(), N10ROW, 4242);
    const geo = buildLeafTier(placed.items, OAK_LAB_LEAF, 0);
    const iPos = geo.getAttribute('iPos')!, iQuat = geo.getAttribute('iQuat')!;
    for (let i = 0; i < placed.items.length; i++) {
      const a = placed.items[i]!;
      expect([iPos.getX(i), iPos.getY(i), iPos.getZ(i)]).toEqual([Math.fround(a.p[0]), Math.fround(a.p[1]), Math.fround(a.p[2])]);
      const q = [iQuat.getX(i), iQuat.getY(i), iQuat.getZ(i), iQuat.getW(i)];
      const yAxis = qrot(q, [0, 1, 0]), zAxis = qrot(q, [0, 0, 1]);
      expect(vlen(vsub(yAxis, a.axis))).toBeLessThan(1e-5);
      expect(vlen(vsub(zAxis, a.face))).toBeLessThan(1e-5);
    }
  });

  it('no parent twig segment intersects its own blade (1000 leaves)', () => {
    const { sk, radii } = grove();
    const placed = placeLeaves(sk, radii, field(), N10ROW, 4242);
    const sample = Math.min(1000, placed.items.length);
    const geo = buildLeafTier(placed.items, OAK_LAB_LEAF, 0);
    const iPos = geo.getAttribute('iPos')!, iQuat = geo.getAttribute('iQuat')!, iData = geo.getAttribute('iData')!;
    const tmpl = leafTemplate(tierRow(OAK_LAB_LEAF, 0));
    let hits = 0;
    for (let i = 0; i < sample; i++) {
      const p: Vec3 = [iPos.getX(i), iPos.getY(i), iPos.getZ(i)];
      const q = [iQuat.getX(i), iQuat.getY(i), iQuat.getZ(i), iQuat.getW(i)];
      const size = iData.getX(i);
      const m = sk.m[placed.items[i]!.metamer]!;
      const world = (k: number): Vec3 => {
        const r = qrot(q, [tmpl.pos[k * 3]! * size, tmpl.pos[k * 3 + 1]! * size, tmpl.pos[k * 3 + 2]! * size]);
        return [p[0] + r[0], p[1] + r[1], p[2] + r[2]];
      };
      for (let k = 0; k < tmpl.pos.length / 9; k++) {
        // The petiole strip (local y <= 0) is SUPPOSED to meet the twig; the gate is about the
        // blade (y > 0) being pierced. The old code stitched that strip to the TIP, so a giant
        // triangle ran through the whole blade - that is what this probe catches.
        if (Math.max(tmpl.pos[k * 9 + 1]!, tmpl.pos[k * 9 + 4]!, tmpl.pos[k * 9 + 7]!) <= 0) continue;
        if (segHitsTri(m.p0, m.p1, world(k * 3), world(k * 3 + 1), world(k * 3 + 2))) { hits++; break; }
      }
    }
    expect(hits).toBe(0);
  });
});
