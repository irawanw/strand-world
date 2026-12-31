/* nearHeadDandelionGeometry.test.ts - the unit pompom's shape invariants
 * (docs/G12_REFERENCE_PASS.md "Dandelion: rebuild the strap layout").
 * Purpose: the near dandelion head is drawn by a vertex shader that REBUILDS this
 *   template per instance from the same config fractions (forbHeadDandelion
 *   .vert.glsl), so a drift between the two is invisible to the renderer: the
 *   pompom still draws, just as the wrong flower. These are the five invariants
 *   the brief lists - the tips sit on the envelope, phi rises with the slot, the
 *   body closes the pole, the rim arches UP off its chord, the knot arches AWAY
 *   from the axis - plus the coverage the photos demand ("no gaps to the ground")
 *   and the buffer/index arithmetic the tris gate quotes.
 * Inputs: createNearHeadDandelionTemplate(), the strap helpers and
 *   NEAR_HEAD_DANDELION_V1.
 * Outputs: pass/fail.
 * How to change safely: every assertion reads the CONFIG, never a copy of a
 *   number from this file; a deliberate shape change updates the config and the
 *   shader, and only then the expectations here. */
import { describe, expect, it } from 'vitest';
import { NEAR_HEAD_DANDELION_V1 as c } from '../../config/forbNearHeadDandelion';
import { BODY_UNDER_T } from './nearHeadDandelionBody';
import {
  GOLDEN_ANGLE,
  KIND_BODY,
  KIND_BRACT,
  KIND_STRAP,
  KIND_THREAD,
  createNearHeadDandelionTemplate,
  dandelionStrapFrame,
  dandelionStrapPoint,
  dandelionU,
  dandelionWidthU,
  nearHeadDandelionCounts
} from './nearHeadDandelionGeometry';

const DEG = Math.PI / 180;
const tpl = createNearHeadDandelionTemplate();
const pos = tpl.bgeo.getAttribute('position').array as Float32Array;
const nrm = tpl.bgeo.getAttribute('normal').array as Float32Array;
const kindAttr = tpl.bgeo.getAttribute('aKind').array as Float32Array;
const strapAttr = tpl.bgeo.getAttribute('aStrap').array as Float32Array;
const tAttr = tpl.bgeo.getAttribute('aT').array as Float32Array;
const sideAttr = tpl.bgeo.getAttribute('aSide').array as Float32Array;
const index = tpl.bgeo.getIndex()!.array as Uint16Array;

const planR = (p: [number, number, number]): number => Math.hypot(p[0], p[1]);
/** the signed plan radius along the strap's own azimuth: negative means the point
 * crossed the head's axis (the fold the old layout could not avoid) */
const radialOf = (slot: number, p: [number, number, number]): number =>
  Math.cos(slot * GOLDEN_ANGLE) * p[0]! + Math.sin(slot * GOLDEN_ANGLE) * p[1]!;

/** the slot's place and the envelope point it must REACH: the ellipsoid, then
 * the knot sink (item 3) that pulls the pole's tips DOWN into the dome. */
const slotPhi = (slot: number): number =>
  Math.acos(1 - dandelionU(slot, c.straps, c.uPow) * (1 - Math.cos(c.phiMaxDeg * DEG)));
const envelopeTip = (slot: number): [number, number, number] => {
  const phi = slotPhi(slot);
  const yaw = slot * GOLDEN_ANGLE;
  return envelopeAt(phi, yaw, dandelionU(slot, c.straps, c.uPow));
};
const envelopeAt = (
  phi: number,
  yaw: number,
  u: number
): [number, number, number] => [
  Math.cos(yaw) * c.envelopeRxy * Math.sin(phi),
  Math.sin(yaw) * c.envelopeRxy * Math.sin(phi),
  c.envelopeZ0 +
    c.envelopeRz * Math.cos(phi) -
    c.knotSink * (1 - smoothstep01(0, c.knotU, u))
];
const smoothstep01 = (a: number, b: number, x: number): number => {
  const k = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-6)));
  return k * k * (3 - 2 * k);
};
/** the tip vertices of one strap: the two columns at t = 1 */
const tipPair = (slot: number): [[number, number, number], [number, number, number]] => [
  dandelionStrapPoint(slot, 1, -1, c).p,
  dandelionStrapPoint(slot, 1, 1, c).p
];
const mid = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
  (a[2] + b[2]) / 2
];

const uOf = (slot: number): number => dandelionU(slot, c.straps, c.uPow);

describe('the strap envelope', () => {
  it('puts every tip on the envelope, between the two side columns', () => {
    // the knot's slots follow the KNOT law (asserted separately), not the envelope
    for (let slot = c.knotStraps; slot < c.straps; slot++) {
      const want = envelopeTip(slot);
      const [a, b] = tipPair(slot);
      const m = mid(a, b);
      // the ellipsoid's own equation, on the point BEFORE the knot sink, so the
      // test does not restate the builder
      const rho = Math.hypot(m[0], m[1]) / c.envelopeRxy;
      const unsunkZ = m[2]! + c.knotSink * (1 - smoothstep01(0, c.knotU, uOf(slot)));
      const zeta = (unsunkZ - c.envelopeZ0) / c.envelopeRz;
      expect(rho * rho + zeta * zeta).toBeCloseTo(1, 6);
      expect(Math.hypot(m[0] - want[0]!, m[1] - want[1]!, m[2] - want[2]!)).toBeLessThan(1e-6);
      // each column sits half a width off the spine, no further; the inner rows
      // are the wider ones, so the ceiling is the wider of the two widths
      expect(Math.hypot(a[0] - b[0]!, a[1] - b[1]!, a[2] - b[2]!)).toBeLessThanOrEqual(
        c.widthRim + 1e-6
      );
    }
  });

  it('rises in phi with the slot, so the rows are equal-area and ringless', () => {
    let phiPrev = -1;
    let phiFirst = 0;
    for (let slot = 0; slot < c.straps; slot++) {
      const tip = envelopeTip(slot);
      // the UNSUNK point: the knot sink moves z, never phi
      const unsunkZ =
        tip[2]! + c.knotSink * (1 - smoothstep01(0, c.knotU, uOf(slot)));
      const phi = Math.atan2(planR(tip) / c.envelopeRxy, (unsunkZ - c.envelopeZ0) / c.envelopeRz);
      expect(phi).toBeGreaterThan(phiPrev);
      if (slot === 0) phiFirst = phi;
      phiPrev = phi;
    }
    // u = (slot+0.5)/N never reaches 1, so the outermost row sits just inside
    // phiMax and the innermost just off the axis.
    expect(phiPrev).toBeGreaterThan((c.phiMaxDeg - 1) * DEG);
    expect(phiPrev).toBeLessThanOrEqual(c.phiMaxDeg * DEG);
    expect(phiFirst).toBeLessThan(0.2);
  });

  it('hangs the rim tips below the base plane and keeps the pole inside', () => {
    const rim = envelopeTip(c.straps - 1);
    expect(rim[2]!).toBeLessThan(0);
    expect(planR(rim)).toBeGreaterThan(c.receptacleR);
    const pole = envelopeTip(0);
    expect(planR(pole)).toBeLessThan(c.receptacleR);
    expect(pole[2]!).toBeGreaterThan(c.receptacleZ);
  });

  it('covers the envelope twice over, so no gap shows the ground', () => {
    // the sum of the straps' own areas against the oblate cap they must hide
    const capArea = 2 * Math.PI * c.envelopeRxy * c.envelopeRz * (1 - Math.cos(c.phiMaxDeg * DEG));
    let strapArea = 0;
    for (let slot = 0; slot < c.straps; slot++) {
      // the real foot and tip, so the knot's straps count as what they are
      const w =
        slot < c.knotStraps
          ? c.knotWidth
          : dandelionWidthU(dandelionU(slot, c.straps, c.uPow), c);
      const foot = dandelionStrapPoint(slot, 0, 0, c).p;
      const tip = dandelionStrapPoint(slot, 1, 0, c).p;
      strapArea += w * Math.hypot(tip[0]! - foot[0]!, tip[1]! - foot[1]!, tip[2]! - foot[2]!);
    }
    expect(strapArea / capArea).toBeGreaterThan(1.5);
  });
});

describe('the arch', () => {
  it('bows a rim strap UP off its chord, so its tip droops', () => {
    const slot = c.straps - 1;
    const foot = dandelionStrapPoint(slot, 0, 0, c).p;
    const tip = dandelionStrapPoint(slot, 1, 0, c).p;
    const midPoint = dandelionStrapPoint(slot, 0.5, 0, c).p;
    const chordMidZ = (foot[2]! + tip[2]!) / 2;
    expect(midPoint[2]!).toBeGreaterThan(chordMidZ);
  });

  it('bows the first strap AWAY from the axis, so the knot closes', () => {
    const foot = dandelionStrapPoint(0, 0, 0, c).p;
    const tip = dandelionStrapPoint(0, 1, 0, c).p;
    const midPoint = dandelionStrapPoint(0, 0.5, 0, c).p;
    const chordMidR = (radialOf(0, foot) + radialOf(0, tip)) / 2;
    expect(radialOf(0, midPoint)).toBeGreaterThan(chordMidR);
    // and it still returns inward: the tip is inside the receptacle's rim
    expect(planR(tip)).toBeLessThan(c.receptacleR);
  });

  it('never folds a tip across the head axis', () => {
    for (let slot = 0; slot < c.straps; slot++) {
      expect(Math.abs(radialOf(slot, dandelionStrapPoint(slot, 1, 0, c).p))).toBeLessThan(
        c.envelopeRxy
      );
      expect(radialOf(slot, dandelionStrapPoint(slot, 0.5, 0, c).p)).toBeGreaterThan(0);
    }
  });
});

describe('the body', () => {
  it('closes the pole so no gap can show the sky', () => {
    let pole = 0;
    for (let v = 0; v < kindAttr.length; v++) {
      const p: [number, number, number] = [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!];
      if (kindAttr[v] === KIND_BODY && tAttr[v] === 0 && planR(p) < 1e-9) pole++;
    }
    expect(pole).toBe(c.bodySides);
  });

  it('roofs the knot with its dome and closes the waist with its cup', () => {
    let domeR = 0;
    let maxZ = -Infinity;
    let lipR = 0;
    let lipZ = Infinity;
    for (let v = 0; v < kindAttr.length; v++) {
      if (kindAttr[v] !== KIND_BODY) continue;
      const r = planR([pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!]);
      maxZ = Math.max(maxZ, pos[v * 3 + 2]!);
      if (tAttr[v]! >= 0) domeR = Math.max(domeR, r);
      else if (Math.abs(tAttr[v]! + 1) < 1e-6) {
        lipR = Math.max(lipR, r);
        lipZ = Math.min(lipZ, pos[v * 3 + 2]!);
      }
    }
    expect(domeR).toBeCloseTo(c.bodyRadiusFrac, 6);
    // Round 3 item 2: the DOME is the knot's floor and must never grow past the
    // feet, or it is the visible centre again.
    expect(domeR).toBeLessThanOrEqual(c.receptacleR + 1e-6);
    expect(maxZ).toBeLessThan(c.envelopeZ0 + c.envelopeRz); // and stay under the tips
    // Round 4 item 2: the UNDERSIDE is a cup that FLARES out as it goes down, so
    // the `dome` plate cannot see the background through the waist. Its lip must
    // reach well past the receptacle and down under the droop.
    expect(c.bodyTaperFrac).toBeLessThan(0);
    expect(lipR).toBeGreaterThan(c.receptacleR);
    expect(lipZ).toBeLessThanOrEqual(0.05);
    // the underside band is present (float32, so compare, do not search)
    expect(Array.from(tAttr).some((x) => Math.abs(x + BODY_UNDER_T) < 1e-6)).toBe(true);
  });
});

describe('the bracts (round 5)', () => {
  it('stands the cup up and curls the outer ring DOWN under the head', () => {
    const innerTip: [number, number, number][] = [];
    const outerTip: [number, number, number][] = [];
    for (let slot = 0; slot < c.bracts; slot++) {
      const { p } = dandelionStrapPoint(slot, 1, 0, c, false, true);
      (slot < c.bractInner ? innerTip : outerTip).push(p);
    }
    expect(innerTip.length).toBe(c.bractInner);
    expect(outerTip.length).toBe(c.bracts - c.bractInner);
    // the inner cup rises from under the receptacle to the head's own base plane
    expect(Math.min(...innerTip.map((p) => p[2]!))).toBeGreaterThan(c.bractFootZ);
    // the outer bract ends WELL BELOW the head, and further out than the cup
    expect(Math.max(...outerTip.map((p) => p[2]!))).toBeLessThan(0);
    expect(Math.max(...outerTip.map((p) => planR(p)))).toBeGreaterThan(
      Math.max(...innerTip.map((p) => planR(p)))
    );
    // a bract is a strap of its own kind in the SAME draw: check the vertices exist
    expect(Array.from(kindAttr).filter((k) => k === KIND_BRACT).length).toBe(
      c.bracts * (c.bractSegments + 1) * 2
    );
  });
});

describe('the knot (round 3 item 2)', () => {
  it('nests its tips INSIDE its feet and curls them over the pole', () => {
    const tipR: number[] = [];
    for (let slot = 0; slot < c.knotStraps; slot++) {
      const foot = dandelionStrapPoint(slot, 0, 0, c).p;
      const tip = dandelionStrapPoint(slot, 1, 0, c).p;
      // the foot sits on the knot's ring and the tip well inside it: IN, not out
      expect(Math.hypot(foot[0]!, foot[1]!)).toBeCloseTo(c.knotFootR, 6);
      /* round 6 head item a FANS the knot (knotTipR1 0.09 -> 0.2, knotBulge 0.26 ->
       * 0.14) and knotFootR moves out with it (0.22 -> 0.26), so the rule keeps its
       * meaning: the outermost tip is 0.224 against a foot ring of 0.26 - the bud
       * still curls IN over the pole, it does not splay out. 0.75 of the ring was
       * the tight fist this item is fixing. */
      expect(planR(tip)).toBeLessThan(c.knotFootR * 0.9);
      // at the top of the head, and nested outward with the slot
      expect(tip[2]!).toBeCloseTo(c.knotTopZ, 6);
      tipR.push(planR(tip));
      // arched AWAY from the axis, so the strap curls back over the pole
      const midPoint = dandelionStrapPoint(slot, 0.5, 0, c).p;
      const chordMidR = (radialOf(slot, foot) + radialOf(slot, tip)) / 2;
      expect(radialOf(slot, midPoint)).toBeGreaterThan(chordMidR);
    }
    expect(tipR[0]!).toBeLessThan(tipR[c.knotStraps - 1]!);
  });
});

describe('the template buffers', () => {
  it('matches the counts the tris gate quotes', () => {
    const counts = nearHeadDandelionCounts(c);
    expect(pos.length / 3).toBe(counts.vertices);
    expect(index.length).toBe(counts.tris * 3);
    // round 3: a 4th strap station and a 3rd thread segment, paid for by dropping
    // to 224 straps - the brief's ceiling for this head is 2,600
    expect(counts.tris).toBeLessThan(2600);
  });

  it('carries every kind, and an index inside the buffer', () => {
    const kinds = new Set(kindAttr);
    expect(kinds.has(KIND_STRAP)).toBe(true);
    expect(kinds.has(KIND_THREAD)).toBe(true);
    expect(kinds.has(KIND_BODY)).toBe(true);
    for (let v = 0; v < kindAttr.length; v++) {
      expect(Number.isFinite(pos[v * 3]!)).toBe(true);
      expect(Number.isFinite(nrm[v * 3]!)).toBe(true);
      expect(Math.hypot(nrm[v * 3]!, nrm[v * 3 + 1]!, nrm[v * 3 + 2]!)).toBeCloseTo(1, 4);
    }
    for (let i = 0; i < index.length; i++) expect(index[i]!).toBeLessThan(kindAttr.length);
  });

  it('gives the threads their own short spiral and full tips', () => {
    let threads = 0;
    for (let v = 0; v < kindAttr.length; v++) if (kindAttr[v] === KIND_THREAD) threads++;
    expect(threads).toBe(c.threads * (c.threadSegments + 1) * 2);
    const foot = dandelionStrapPoint(0, 0, 0, c, true).p;
    const tip = dandelionStrapPoint(0, 1, 0, c, true).p;
    expect(tip[2]!).toBeGreaterThan(foot[2]!); // they stand out of the surface
    // foot under the envelope, tip threadLengthFrac past it: total reach is the
    // past-bit plus the sink
    expect(Math.hypot(tip[0]! - foot[0]!, tip[1]! - foot[1]!, tip[2]! - foot[2]!)).toBeLessThan(
      (c.threadLengthFrac + c.threadFootSink) * 1.05
    );
    // item 5: they cover the WHOLE upper dome, not a tube at the pole, and every
    // foot sits under the envelope point it stands through
    const last = c.threads - 1;
    const uLast = dandelionU(last, c.threads, c.uPow);
    const phiLast = uLast * c.threadPhiMaxDeg * DEG;
    expect(phiLast).toBeGreaterThan((c.threadPhiMaxDeg - 8) * DEG);
    const f = dandelionStrapFrame(last, c, true);
    const envR = c.envelopeRxy * Math.sin(phiLast);
    const envZ = c.envelopeZ0 + c.envelopeRz * Math.cos(phiLast) -
      c.knotSink * (1 - smoothstep01(0, c.knotU, uLast));
    expect(Math.hypot(f.fx, f.fy)).toBeLessThan(envR);
    expect(f.footZ).toBeLessThan(envZ);
    const tipLast = dandelionStrapPoint(last, 1, 0, c, true).p;
    expect(Math.hypot(tipLast[0]!, tipLast[1]!, tipLast[2]!)).toBeGreaterThan(envZ);
  });

  it('keeps a strap two columns wide and the side attribute at +-1', () => {
    for (let v = 0; v < kindAttr.length; v++) {
      // round 5 item b: a body vertex carries its AZIMUTH, not a side
      if (kindAttr[v] === KIND_BODY) {
        expect(sideAttr[v]!).toBe(0);
      } else expect(Math.abs(sideAttr[v]!)).toBe(1);
    }
    expect(strapAttr[0]).toBe(0);
    expect(tAttr[0]).toBe(0);
  });
});
