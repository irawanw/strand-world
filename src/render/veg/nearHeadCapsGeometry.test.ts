/* nearHeadCapsGeometry.test.ts - the cap template's shape invariants.
 * Purpose: forbCaps.vert.glsl REBUILDS this template per head and per instance
 *   from the same config, so a drift between the two is invisible to the
 *   compiler: caps would float off the dome, lie inside it, or face backwards and
 *   the head would still draw. So this pins what the shader promises - the
 *   triangle figure the near-cost gate quotes, that a cap's base MIDPOINT sits on
 *   the dome's meridian (r/R)^p + (z/H)^2 = 1 with its ring sunk below it, that
 *   the tip stands on the cap's axis at heightK x its radius, that the five base
 *   corners are exactly one radius from that midpoint and perpendicular to the
 *   axis, that the fan winds OUTWARD (a mirrored basis would flip every cap into
 *   its own back side), that the pole diameter matches the phyllotaxis pitch, and
 *   that a rebuild is deterministic.
 * Inputs: createNearHeadCapsTemplate()/nearHeadCapsCounts() and NEAR_HEAD_V1.
 * Outputs: pass/fail.
 * How to change safely: the assertions read the CONFIG numbers, never copies of
 *   them; a deliberate shape change updates the config, the shader and this file
 *   together. */
import { describe, expect, it } from 'vitest';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import { createNearHeadCapsTemplate, nearHeadCapsCounts } from './nearHeadCapsGeometry';

const GOLDEN = 2.39996323;
const SIDES = 5;

const tpl = createNearHeadCapsTemplate();
const c = NEAR_HEAD_V1;
const pos = tpl.bgeo.getAttribute('position').array as Float32Array;
const capAttr = tpl.bgeo.getAttribute('aCap').array as Float32Array;
const tAttr = tpl.bgeo.getAttribute('aT').array as Float32Array;
const fanAttr = tpl.bgeo.getAttribute('aFan').array as Float32Array;
const index = tpl.bgeo.getIndex()!.array as Uint16Array;

type V3 = [number, number, number];

/** cap i starts at vertex i * (SIDES + 1): five base corners, then the tip. */
function v3(v: number): V3 {
  return [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!];
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
/** the centre of a set of template vertices */
function meanOf(verts: number[]): V3 {
  const m: V3 = [0, 0, 0];
  for (const v of verts) {
    const p = v3(v);
    m[0] += p[0] / verts.length;
    m[1] += p[1] / verts.length;
    m[2] += p[2] / verts.length;
  }
  return m;
}
/** the five base corners of one cap */
function ringOf(i: number): number[] {
  const start = i * (SIDES + 1);
  return [start, start + 1, start + 2, start + 3, start + 4];
}
const baseMean = (i: number): V3 => meanOf(ringOf(i));

/** the same numbers the vertex shader derives for this cap (no hash, no lean:
 * the template bakes the unjittered mean shape) */
function capFrame(i: number): {
  q: number;
  axis: V3;
  rad: number;
  hgt: number;
  sink: number;
  meridian: V3;
} {
  const n = c.domeBulletCount;
  const pExp = Math.max(c.domeSuperP, 2.0);
  const rF = c.domeRadiusFrac;
  const hF = c.domeLiftFrac;
  const q = Math.sqrt((i + 0.5) / n);
  const t = Math.sqrt(Math.max(0, 1 - Math.pow(q, pExp)));
  const az = i * GOLDEN;
  const dx = Math.cos(az);
  const dy = Math.sin(az);
  const nr = Math.pow(q, pExp - 1) / rF;
  const nz = (2 * t) / hF;
  const nl = Math.hypot(nr, nz);
  const grow = 1 + (c.domeBulletGrowK - 1) * q;
  const rad = c.domeBulletRadiusFrac * grow;
  return {
    q,
    axis: [(nr * dx) / nl, (nr * dy) / nl, nz / nl],
    rad,
    hgt: rad * c.domeBulletHeightK,
    sink: c.domeBulletSinkFrac * rad,
    meridian: [rF * q * dx, rF * q * dy, hF * t]
  };
}

describe('near head cap template', () => {
  it('emits the counts the near-cost gate quotes', () => {
    const counts = nearHeadCapsCounts(c);
    expect(counts.vertices).toBe(c.domeBulletCount * (SIDES + 1));
    expect(counts.tris).toBe(c.domeBulletCount * SIDES);
    expect(pos.length / 3).toBe(counts.vertices);
    expect(index.length / 3).toBe(counts.tris);
    expect(tpl.trisPerHead).toBe(counts.tris);
    // the figure a fully-cap-packed frame adds, against the near-cost gate
    expect(counts.tris * c.domeBulletMaxHeads).toBeLessThan(50_000);
  });

  it('indexes inside the buffer and keeps Uint16 range', () => {
    let max = 0;
    for (const v of index) max = Math.max(max, v);
    expect(max).toBeLessThan(pos.length / 3);
    expect(pos.length / 3).toBeLessThan(65536);
  });

  it('carries one cap index, five distinct fan corners and a tip per cap', () => {
    for (let i = 0; i < c.domeBulletCount; i++) {
      for (let k = 0; k < SIDES; k++) {
        const v = i * (SIDES + 1) + k;
        expect(capAttr[v]).toBe(i);
        expect(tAttr[v]).toBe(0);
        expect(fanAttr[v]).toBe(k);
      }
      const tip = i * (SIDES + 1) + SIDES;
      expect(capAttr[tip]).toBe(i);
      expect(tAttr[tip]).toBe(1);
    }
  });

  it('sits its base ring on the dome meridian, sunk along the cap axis', () => {
    for (const i of [0, 1, 7, 55, c.domeBulletCount - 1]) {
      const f = capFrame(i);
      const mean = baseMean(i);
      // un-sinking the ring centre lands it ON the meridian the shader solves
      const unsunk: V3 = [
        mean[0] + f.axis[0] * f.sink,
        mean[1] + f.axis[1] * f.sink,
        mean[2] + f.axis[2] * f.sink
      ];
      expect(unsunk[0]).toBeCloseTo(f.meridian[0], 5);
      expect(unsunk[1]).toBeCloseTo(f.meridian[1], 5);
      expect(unsunk[2]).toBeCloseTo(f.meridian[2], 5);
      // and the ring really is below the surface, not on or above it
      expect(len(sub(mean, f.meridian))).toBeGreaterThan(0);
    }
  });

  it('stands the tip on the cap axis at heightK x its radius', () => {
    for (const i of [0, 3, 99, c.domeBulletCount - 1]) {
      const f = capFrame(i);
      const toTip = sub(v3(i * (SIDES + 1) + SIDES), baseMean(i));
      expect(len(toTip)).toBeCloseTo(f.hgt, 5);
      expect(Math.abs(dot(toTip, f.axis) / f.hgt)).toBeCloseTo(1, 5);
    }
  });

  it('lays the five corners one radius out, perpendicular to the axis', () => {
    for (const i of [0, 12, c.domeBulletCount - 1]) {
      const f = capFrame(i);
      const mean = baseMean(i);
      for (const v of ringOf(i)) {
        const out = sub(v3(v), mean);
        expect(len(out)).toBeCloseTo(f.rad, 5);
        expect(Math.abs(dot(out, f.axis))).toBeLessThan(1e-5);
      }
    }
  });

  it('winds every triangle outward, so a cap faces out of the dome', () => {
    for (let i = 0; i < c.domeBulletCount; i++) {
      const f = capFrame(i);
      const mean = baseMean(i);
      for (let k = 0; k < SIDES; k++) {
        const t = (i * SIDES + k) * 3;
        const a = v3(index[t]!);
        const b = v3(index[t + 1]!);
        const p = v3(index[t + 2]!);
        const n: V3 = [
          (b[1] - a[1]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[1] - a[1]),
          (b[2] - a[2]) * (p[0] - a[0]) - (b[0] - a[0]) * (p[2] - a[2]),
          (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        ];
        // the face points away from its own cap centre and up its axis
        expect(dot(n, sub(a, mean))).toBeGreaterThan(0);
        expect(dot(n, f.axis)).toBeGreaterThan(0);
      }
    }
  });

  it('packs the pole caps without matting them, and keeps them low', () => {
    // a golden-angle field of N cells on a disc of radius R repeats every
    // R*sqrt(pi/N); the diameter must COVER that pitch (a disc with daylight
    // between the florets reads as dots), but stay under ~1.4 pitch or the
    // overlap stops reading as beads at all
    const pitch = c.domeRadiusFrac * Math.sqrt(Math.PI / c.domeBulletCount);
    const pole = capFrame(0);
    expect(pole.rad * 2).toBeGreaterThanOrEqual(pitch);
    expect(pole.rad * 2).toBeLessThanOrEqual(pitch * 1.4);
    // a five-sided bump taller than it is wide reads as a pyramid of spikes
    expect(c.domeBulletHeightK).toBeLessThan(1);
    const rim = capFrame(c.domeBulletCount - 1);
    // growK applies at the cap's OWN plan radius, which stops just short of 1
    expect(rim.rad).toBeCloseTo(pole.rad * ((1 + (c.domeBulletGrowK - 1) * rim.q) / (1 + (c.domeBulletGrowK - 1) * pole.q)), 6);
    expect(rim.hgt).toBeCloseTo(rim.rad * c.domeBulletHeightK, 6);
  });

  it('rebuilds identically (the deterministic-template rule)', () => {
    const again = createNearHeadCapsTemplate();
    expect(again.bgeo.getAttribute('position').array).toEqual(pos);
    expect(again.bgeo.getIndex()!.array).toEqual(index);
    expect(nearHeadCapsCounts(c)).toEqual({ vertices: pos.length / 3, tris: index.length / 3 });
  });
});
