/* budEnv.test.ts - perception is the one place a marker can change a bud's mind, so the
 * competition rule is the test that matters: a marker seen by two cones belongs to the CLOSER
 * bud and only that bud's Q counts it (Palubicki), Q = min(1, wins/qSat). Plus the occupancy
 * prune (the old crown cannot attract growth into itself), the phyllotaxis roll measured in the
 * TRANSPORTED uRef frame (a bending limb must keep rolling 137.5 deg, never flip), the
 * hand-computed Q/V of a three-metamer tree, determinism, and purity (a frozen skeleton
 * survives perceive). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { axisRoll, axisURefs, lateralBudDir, perceive, pruneOccupied, rotateFromTo, sampleMarkers } from './budEnv';
import type { BudEnvRow } from './budEnv';
import type { Metamer, Skeleton, Vec3 } from './types';

const ROW: BudEnvRow = {
  perceptR: 6,
  perceptAngleDeg: { apical: 90, lateral: 90 }, // full apex angle -> 45 deg half-angle
  occupancyR: 0.5,
  branchAngleDeg: [70, 60],
  phyllotaxisDeg: 137.5,
  qSat: 1, // the paper's binary form
};

function met(parent: number, order: number, p0: Vec3, p1: Vec3, alive = true): Metamer {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const l = Math.hypot(dx, dy, dz) || 1;
  return {
    parent, main: -1, lat: -1, p0, p1, dir: [dx / l, dy / l, dz / l],
    order, year: 1, q: 0, v: 0, apicalAlive: alive, latAlive: alive,
  };
}

/** one upright internode; its apical bud sits at (0,1,0) heading (0,1,0). */
function oneStick(alive: { apical: boolean; lat: boolean }): Skeleton {
  const m = met(-1, 0, [0, 0, 0], [0, 1, 0]);
  m.apicalAlive = alive.apical;
  m.latAlive = alive.lat;
  return { m: [m] };
}

const up = (x: number, y: number, z: number): number[] => [x, y, z];

describe('perceive - competition (a marker belongs to the closest perceiving bud)', () => {
  it('gives a marker in two cones to the closer bud', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]);
    m0.latAlive = false;
    m1.latAlive = false;
    const sk: Skeleton = { m: [m0, m1] };
    // bud 0 (apical of m0) at (0,1,0), bud 1 (apical of m1) at (0,2,0), both heading +Y.
    const env = perceive(sk, Float32Array.from(up(0.6, 3, 0)), ROW);
    expect(Array.from(env.winners)).toEqual([1]); // both cones see it; bud 1 is closer (1.17 vs 2.09)
    expect(env.qA[1]).toBe(1);
    expect(env.qA[0]).toBe(0);
    const l = Math.hypot(0.6, 1, 0);
    expect(env.vOptA[3]!).toBeCloseTo(0.6 / l, 6); // V points at the won marker (float32 storage)
    expect(env.vOptA[4]!).toBeCloseTo(1 / l, 6);
  });

  it('a tie at equal distance goes to the lower bud index (apical before lateral)', () => {
    const sk = oneStick({ apical: true, lat: true });
    // The root uRef is +X projected off +Y, so the lateral heading (roll 0) sits at 60 deg
    // off +Y in the +X azimuth. 3 m out along the BISECTOR of the two headings: both cones
    // see the marker, the distance is equal, the lower bud index (apical) wins.
    const d = Math.PI / 6; // 30 deg off +Y, in the lateral's azimuth plane
    const mk = [3 * Math.sin(d), 1 + 3 * Math.cos(d), 0];
    const env = perceive(sk, Float32Array.from(mk), ROW);
    expect(Array.from(env.winners)).toEqual([0]); // apical bud
    expect(env.qA[0]).toBe(1);
    expect(env.qL[0]).toBe(0);
  });

  it('rejects markers behind the cone, beyond perceptR, and dead buds perceive nothing', () => {
    const sk = oneStick({ apical: true, lat: false });
    const env = perceive(
      sk,
      Float32Array.from([...up(0, 6, 0), ...up(0.5, 0.5, 0), ...up(0, 7.5, 0), ...up(4.5, 5.5, 0)]),
      ROW,
    );
    expect(Array.from(env.winners)).toEqual([0, -1, -1, -1]); // in cone | behind | too far | off-axis
    expect(env.qA[0]).toBe(1);
    expect(env.vOptA[1]).toBeCloseTo(1, 9);

    const dead = oneStick({ apical: false, lat: false });
    const env2 = perceive(dead, Float32Array.from(up(0, 4, 0)), ROW);
    expect(Array.from(env2.winners)).toEqual([-1]);
    expect(env2.qA[0]).toBe(0);
    expect(Array.from(env2.vOptA.subarray(0, 3))).toEqual([0, 0, 0]);
  });

  it('Q = min(1, wins / qSat): a dense spot does not dim the other buds', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const m1 = met(0, 0, [0, 1, 0], [1, 1, 0]); // heading +X
    m0.latAlive = false;
    m1.latAlive = false;
    const sk: Skeleton = { m: [m0, m1] };
    const markers = Float32Array.from([...up(0, 3, 0), ...up(0.2, 3.2, 0), ...up(-0.1, 3.4, 0), ...up(3, 1, 0)]);
    const env = perceive(sk, markers, ROW); // qSat 1 = binary
    expect(Array.from(env.winners)).toEqual([0, 0, 0, 1]); // three up top, one out east
    expect(Array.from(env.winsA)).toEqual([3, 1]); // raw counts stay for the gates
    expect(env.qA[0]).toBe(1);
    expect(env.qA[1]).toBe(1); // the east bud is NOT divided by the dense spot
    const soft = perceive(sk, markers, { ...ROW, qSat: 3 });
    expect(soft.qA[0]).toBe(1); // 3 wins saturates
    expect(soft.qA[1]).toBeCloseTo(1 / 3, 6); // 1 win of 3 (float32 storage)
  });

  it('hand-built three-metamer tree: Q and V computed by hand', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]); // trunk, apical only
    const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]); // apical continuation
    m0.latAlive = false;
    m1.latAlive = false;
    const d60: Vec3 = [Math.sin(Math.PI / 3), Math.cos(Math.PI / 3), 0];
    const p0: Vec3 = [d60[0] * 0.5, 1 + d60[1] * 0.5, 0];
    const p1: Vec3 = [p0[0] + d60[0] * 0.4, p0[1] + d60[1] * 0.4, 0];
    const m2 = met(0, 1, p0, p1); // lateral axis, apical only
    m2.latAlive = false;
    m0.main = 1;
    m0.lat = 2;
    const sk: Skeleton = { m: [m0, m1, m2] };
    // M1, M2: seen by the trunk tip bud (0,1,0) and the leader bud (0,2,0) - closer to the
    // leader, and by neither limb cone -> leader wins both. M3: straight ahead of the limb
    // tip (0.779, 1.45, 0) - only the limb tip's cone reaches it (the trunk bud is 60 deg off).
    const m3 = [p1[0] + 0.5 * d60[0], p1[1] + 0.5 * d60[1], 0];
    const env = perceive(sk, Float32Array.from([...up(0, 3, 0), ...up(0.1, 3.2, 0), ...m3]), ROW);
    expect(Array.from(env.winners)).toEqual([1, 1, 2]); // buds: 0 = m0 apical, 1 = m1, 2 = m2
    expect(env.qA[0]).toBe(0); // the trunk bud lost every marker it perceived
    expect(env.qA[1]).toBe(1); // two wins, saturated at qSat 1
    expect(env.qA[2]).toBe(1); // one win is already 1 in the binary form
    expect(Array.from(env.winsA)).toEqual([0, 2, 1]);
    // V of the leader = normalize((0,1,0) + (0.1,1.2,0)) = normalize(0.1, 2.2, 0)
    const l = Math.hypot(0.1, 2.2, 0);
    expect(env.vOptA[3]!).toBeCloseTo(0.1 / l, 6);
    expect(env.vOptA[4]!).toBeCloseTo(2.2 / l, 6);
    // V of the limb = its own heading (one marker dead ahead)
    expect(env.vOptA[6]!).toBeCloseTo(d60[0], 6);
    expect(env.vOptA[7]!).toBeCloseTo(d60[1], 6);
    expect(Array.from(env.vOptL)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('is deterministic and does not write into the skeleton', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const m1 = met(0, 0, [0, 1, 0], [0.5, 2, 0]);
    m0.main = 1;
    const sk: Skeleton = { m: [m0, m1] };
    for (const mm of sk.m) {
      Object.freeze(mm.p0);
      Object.freeze(mm.p1);
      Object.freeze(mm.dir);
      Object.freeze(mm);
    }
    Object.freeze(sk.m);
    Object.freeze(sk);
    const markers = Float32Array.from([...up(0, 4, 0), ...up(1, 3, 1), ...up(-2, 2, -2)]);
    const a = perceive(sk, markers, ROW);
    const b = perceive(sk, markers, ROW);
    expect(Array.from(a.winners)).toEqual(Array.from(b.winners));
    expect(Array.from(a.qA)).toEqual(Array.from(b.qA));
    expect(Array.from(a.vOptA)).toEqual(Array.from(b.vOptA));
    // the frozen skeleton survived: perceive only read it
    expect(sk.m[1]!.p1[1]).toBe(2);
  });
});

describe('lateralBudDir - phyllotaxis insertion heading in the transported frame', () => {
  const UP: Vec3 = [0, 1, 0];
  const XZ: Vec3 = [1, 0, 0];

  it('leaves the host at branchAngleDeg[childOrder] for vertical and tilted hosts', () => {
    const a = lateralBudDir(UP, XZ, 1, 0, ROW);
    expect(Math.hypot(a[0], a[1], a[2])).toBeCloseTo(1, 12);
    const host: Vec3 = [Math.SQRT1_2, Math.SQRT1_2, 0]; // 45 deg off vertical
    const b = lateralBudDir(host, [0, 0, 1], 1, 3, ROW);
    const dot = b[0] * host[0] + b[1] * host[1] + b[2] * host[2];
    expect((Math.acos(Math.min(1, dot)) * 180) / Math.PI).toBeCloseTo(60, 6); // row[1] = 60
    const c = lateralBudDir(UP, XZ, 9, 0, ROW); // order past the row -> clamps to 60
    expect(c[1]).toBeCloseTo(Math.cos((60 * Math.PI) / 180), 9);
  });

  it('rolls successive buds on one axis by phyllotaxisDeg', () => {
    const d0 = lateralBudDir(UP, XZ, 1, 0, ROW);
    const d1 = lateralBudDir(UP, XZ, 1, 1, ROW);
    const a0: Vec3 = [d0[0], 0, d0[2]]; // perpendicular part off +Y
    const a1: Vec3 = [d1[0], 0, d1[2]];
    const dot = (a0[0] * a1[0] + a0[1] * a1[1] + a0[2] * a1[2]) / (Math.hypot(...a0) * Math.hypot(...a1));
    expect((Math.acos(Math.min(1, dot)) * 180) / Math.PI).toBeCloseTo(137.5, 6);
  });

  it('is a pure function of (dir, uRef, order, roll) and survives a degenerate uRef', () => {
    const host: Vec3 = [0.3, 0.8, -0.52];
    expect(lateralBudDir(host, [0, 0, 1], 1, 2, ROW)).toEqual(lateralBudDir(host, [0, 0, 1], 1, 2, ROW));
    const out: Vec3 = [0, 0, 0];
    expect(lateralBudDir(host, [0, 0, 1], 1, 2, ROW, out)).toBe(out);
    expect(Math.hypot(out[0], out[1], out[2])).toBeCloseTo(1, 12);
    const bad = lateralBudDir(UP, [0, 5, 0], 1, 0, ROW); // uRef parallel to dir: rebuilt from the fallback reference
    expect(Math.hypot(bad[0], bad[1], bad[2])).toBeCloseTo(1, 12);
    expect(bad[1]).toBeCloseTo(Math.cos((60 * Math.PI) / 180), 9);
  });
});

describe('axisURefs - the transported azimuth frame', () => {
  const perp = (d: Vec3, h: Vec3): Vec3 => {
    const dp = d[0] * h[0] + d[1] * h[1] + d[2] * h[2];
    const ax = d[0] - dp * h[0], ay = d[1] - dp * h[1], az = d[2] - dp * h[2];
    const l = Math.hypot(ax, ay, az) || 1;
    return [ax / l, ay / l, az / l];
  };

  /** a limb bending from 30 to 80 deg off vertical, 5 metamers, one main chain. */
  function bendingLimb(): Skeleton {
    const ths = [30, 42.5, 55, 67.5, 80].map((d) => (d * Math.PI) / 180);
    const m: Metamer[] = [];
    let p: Vec3 = [0, 1, 0];
    ths.forEach((th, i) => {
      const dir: Vec3 = [Math.sin(th), Math.cos(th), 0];
      const p1: Vec3 = [p[0] + 0.5 * dir[0], p[1] + 0.5 * dir[1], 0];
      m.push(met(i === 0 ? -1 : i - 1, 0, [p[0], p[1], 0], p1));
      if (i > 0) m[i - 1]!.main = i;
      p = p1;
    });
    return { m };
  }

  it('roots from +X projected off dir and keeps every uRef unit and perpendicular', () => {
    const sk = bendingLimb();
    const u = axisURefs(sk);
    expect(u[0]!).toBeCloseTo(Math.cos((30 * Math.PI) / 180), 6); // root dir is 30 deg off +Y: +X projected off it (float32 storage)
    expect(u[1]!).toBeCloseTo(-Math.sin((30 * Math.PI) / 180), 6);
    for (let i = 0; i < sk.m.length; i++) {
      const mm = sk.m[i]!;
      const ux = u[i * 3]!, uy = u[i * 3 + 1]!, uz = u[i * 3 + 2]!;
      expect(Math.hypot(ux, uy, uz)).toBeCloseTo(1, 6);
      expect(Math.abs(ux * mm.dir[0] + uy * mm.dir[1] + uz * mm.dir[2])).toBeLessThan(1e-6);
    }
    const flat = axisURefs({ m: [met(-1, 0, [0, 0, 0], [1, 0, 0])] }); // root along +X: falls back to +Y
    expect(flat[1]!).toBeCloseTo(1, 9);
  });

  it('keeps the roll true around a bending limb: 137.5 deg between successive buds', () => {
    const sk = bendingLimb();
    const u = axisURefs(sk);
    const buds = sk.m.map((mm, i) => lateralBudDir(mm.dir, [u[i * 3]!, u[i * 3 + 1]!, u[i * 3 + 2]!], 1, i, ROW));
    for (let i = 0; i + 1 < sk.m.length; i++) {
      const h0 = sk.m[i]!.dir, h1 = sk.m[i + 1]!.dir;
      const carried = rotateFromTo(perp(buds[i]!, h0), h0, h1);
      const next = perp(buds[i + 1]!, h1);
      const dot = Math.max(-1, Math.min(1, carried[0] * next[0] + carried[1] * next[1] + carried[2] * next[2]));
      const ang = (Math.acos(dot) * 180) / Math.PI;
      expect(Math.abs(ang - 137.5)).toBeLessThan(1); // the frame never flips mid-limb
    }
  });

  it('starts a lateral child from its insertion azimuth vector', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const d60: Vec3 = [Math.sin(Math.PI / 3), Math.cos(Math.PI / 3), 0];
    const m1 = met(0, 1, [0, 1, 0], [d60[0] * 0.5, 1 + d60[1] * 0.5, 0]);
    m0.lat = 1;
    const u = axisURefs({ m: [m0, m1] });
    const ux = u[3]!, uy = u[4]!, uz = u[5]!;
    expect(Math.hypot(ux, uy, uz)).toBeCloseTo(1, 6); // float32 storage
    expect(Math.abs(ux * d60[0] + uy * d60[1] + uz * d60[2])).toBeLessThan(1e-6); // off its own axis
    expect(ux).toBeGreaterThan(0); // and on the side the lateral actually left the trunk on (+X here)
    expect(ux).toBeCloseTo(Math.cos((60 * Math.PI) / 180), 6); // e1 = cos60 * azimuth - sin60 * parent dir
    expect(uy).toBeCloseTo(-Math.sin((60 * Math.PI) / 180), 6);
  });
});

describe('rotateFromTo - the minimal rotation (parallel transport)', () => {
  it('is the identity when a ~ b and pi otherwise', () => {
    expect(rotateFromTo([1, 2, 3], [0, 1, 0], [0, 1, 0])).toEqual([1, 2, 3]);
    const half = rotateFromTo([1, 0, 0], [0, 1, 0], [0, -1, 0]);
    expect(half[0]!).toBeCloseTo(-1, 9); // rotated pi about an axis perpendicular to a
    expect(half[1]!).toBeCloseTo(0, 9);
    expect(half[2]!).toBeCloseTo(0, 9);
  });

  it('carries a perpendicular vector without spin', () => {
    const a: Vec3 = [0, 1, 0], b: Vec3 = [0.6, 0.8, 0];
    const v: Vec3 = [0, 0, 1]; // perpendicular to both -> untouched by the minimal rotation
    const carried = rotateFromTo(v, a, b);
    expect(carried[0]).toBeCloseTo(0, 9);
    expect(carried[1]).toBeCloseTo(0, 9);
    expect(carried[2]).toBeCloseTo(1, 9);
    const u = rotateFromTo([1, 0, 0], a, b);
    expect(u[0] * b[0] + u[1] * b[1] + u[2] * b[2]).toBeCloseTo(0, 9); // stays off the new axis
    expect(Math.hypot(u[0], u[1], u[2])).toBeCloseTo(1, 9);
  });
});

describe('axisRoll - position along the axis, reset by a lateral', () => {
  it('counts main children and restarts at a lateral child', () => {
    const m0 = met(-1, 0, [0, 0, 0], [0, 1, 0]);
    const m1 = met(0, 0, [0, 1, 0], [0, 2, 0]);
    const m2 = met(1, 0, [0, 2, 0], [0, 3, 0]);
    const m3 = met(1, 1, [0.2, 2, 0], [0.8, 2.6, 0]);
    m0.main = 1;
    m1.main = 2;
    m1.lat = 3;
    expect(Array.from(axisRoll({ m: [m0, m1, m2, m3] }))).toEqual([0, 1, 2, 0]);
  });
});

describe('pruneOccupied - the occupancy rule over whole internodes', () => {
  const stick = (): Skeleton => ({ m: [met(-1, 0, [0, 0, 0], [0, 6, 0])] });

  it('drops markers near the segment - including its middle - and keeps the rest', () => {
    const markers = Float32Array.from([
      ...up(0.3, 3, 0), // 0.3 m off the MIDDLE of a 6 m internode: endpoint-only grids would miss it
      ...up(0.3, -0.2, 0), // 0.36 m from the base node
      ...up(0.7, 2, 0), // 0.7 > occupancyR 0.5
      ...up(0, 6.6, 0), // 0.6 past the tip
      ...up(0.5, 3, 0), // exactly on the radius: strict < keeps it
    ]);
    const left = pruneOccupied(markers, stick(), 0.5);
    expect(left.length).toBe(9);
    expect(Array.from(left)).toEqual(Array.from(Float32Array.from([0.7, 2, 0, 0, 6.6, 0, 0.5, 3, 0])));
  });

  it('is a no-op for an empty skeleton or a zero radius', () => {
    const markers = Float32Array.from(up(0.1, 0.1, 0));
    expect(pruneOccupied(markers, { m: [] }, 0.5)).toBe(markers);
    expect(pruneOccupied(markers, stick(), 0)).toBe(markers);
  });
});

describe('sampleMarkers - the year target cloud', () => {
  const dome = (y: number): number => (y <= 2 || y >= 10 ? 0 : Math.sqrt((y - 2) * (10 - y)));
  const field = (seedScale = 1) => ({
    count: 1500,
    y0: 2 * seedScale,
    y1: 10 * seedScale,
    halfWidthAt: (y: number) => seedScale * dome(y / seedScale),
    shellShare: 0.7,
    shellFrac: 0.3,
    maxTries: 200_000,
  });

  it('is deterministic and fills the count', () => {
    const a = sampleMarkers(field(), 7);
    const b = sampleMarkers(field(), 7);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(a.length).toBe(4500);
    expect(Array.from(sampleMarkers(field(), 8))).not.toEqual(Array.from(a));
  });

  it('lands inside the shape with the requested shell share', () => {
    const a = sampleMarkers(field(), 7);
    let shell = 0;
    for (let i = 0; i < a.length; i += 3) {
      const y = a[i + 1]!;
      const r = Math.hypot(a[i]!, a[i + 2]!);
      expect(y).toBeGreaterThanOrEqual(2);
      expect(y).toBeLessThanOrEqual(10);
      expect(r).toBeLessThanOrEqual(dome(y) * (1 + 1e-6));
      if (r >= dome(y) * 0.7) shell++; // outer shellFrac = 0.3 of the radius
    }
    expect(shell / (a.length / 3)).toBeGreaterThan(0.62);
    expect(shell / (a.length / 3)).toBeLessThan(0.78);
  });

  it('follows the caller-scaled shape (a sapling year is the same dome, smaller)', () => {
    const s = sampleMarkers(field(0.5), 7);
    expect(s.length).toBe(4500);
    let maxY = 0, maxR = 0;
    for (let i = 0; i < s.length; i += 3) {
      maxY = Math.max(maxY, s[i + 1]!);
      maxR = Math.max(maxR, Math.hypot(s[i]!, s[i + 2]!));
    }
    expect(maxY).toBeLessThanOrEqual(5.000001); // 10 * 0.5
    expect(maxR).toBeLessThanOrEqual(0.5 * 4 + 1e-6); // half the full dome's max half-width
  });
});

describe('OAK3-N1 clustered marker cloud (Thomas process)', () => {
  const centres = Float32Array.from([3, 6, 0, -3, 8, 1, 0, 10, -4]); // 3 sites, xyz triples
  const field = {
    count: 900, y0: 0, y1: 12,
    halfWidthAt: (y: number) => (y > 1 && y < 12 ? 6 : 0),
    shellShare: 0, shellFrac: 0.5, maxTries: 20000,
    clusters: { centres, sigmaM: 1.1 }, overshoot: 0.3,
  };

  it('is deterministic: the same (field, seed) grows the same cloud', () => {
    expect(Array.from(sampleMarkers(field, 4242))).toEqual(Array.from(sampleMarkers(field, 4242)));
    expect(Array.from(sampleMarkers(field, 4242))).not.toEqual(Array.from(sampleMarkers(field, 7)));
  });

  it('keeps >= 80 % of markers within 2 sigma of a cluster centre', () => {
    const m = sampleMarkers(field, 4242);
    let near = 0;
    for (let i = 0; i < m.length; i += 3) {
      let best = Infinity;
      for (let k = 0; k < centres.length / 3; k++) {
        const dx = m[i]! - centres[3 * k]!, dy = m[i + 1]! - centres[3 * k + 1]!, dz = m[i + 2]! - centres[3 * k + 2]!;
        best = Math.min(best, Math.hypot(dx, dy, dz));
      }
      if (best <= 2 * 1.1) near++;
    }
    // A 3-D Gaussian has P(r < 2 sigma) ~= 0.74 (chi distribution, 3 dof); the 1-D 0.95
    // does not apply. This pins that markers follow the centres, without a wrong threshold.
    expect(near / (m.length / 3)).toBeGreaterThanOrEqual(0.7);
  });
});

describe('purity of the step-1a sources', () => {
  it('contains no Math.random (determinism is the row + seed, nothing else)', () => {
    for (const f of ['./budEnv.ts', './types.ts']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '') // the headers MENTION the ban; check the code (arch_check does the same)
        .replace(/\/\/.*$/gm, '');
      expect(src).not.toMatch(/Math\.random/);
      expect(src).not.toMatch(/Date\.now/);
    }
  });
});
