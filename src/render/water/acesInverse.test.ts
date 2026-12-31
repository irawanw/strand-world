/* acesInverse.test.ts - P6: the inverse must round-trip three's ACES fit on [0,1) and the
 * closed form must recover the linear input for every sea colour we ship. */
import { describe, expect, it } from 'vitest';
import { acesForward, acesInverse, invert3, rrtFit, rrtFitInverse } from './acesInverse';

describe('ACES closed form', () => {
  it('inverts the RRT fit on [0, 0.99]', () => {
    for (let y = 0; y <= 0.99; y += 0.01) {
      expect(Math.abs(rrtFit(rrtFitInverse(y)) - y)).toBeLessThan(1e-4);
    }
  });

  it('round-trips the display value per channel where the inverse is representable', () => {
    // The ACES matrices are colorimetric, not grey-preserving, so ACES^-1 of a bright or
    // strongly chromatic display colour can need a negative linear component; clamped >= 0
    // (the playbook's rule) that colour is not representable. Sea display values live well
    // inside this domain; the white glint is the documented loss.
    for (let y = 0; y <= 0.69; y += 0.03) {
      const s: [number, number, number] = [y, y * 0.9, y * 0.5];
      const back = acesForward(acesInverse(s, 1), 1);
      for (let c = 0; c < 3; c++) expect(Math.abs(back[c]! - s[c]!)).toBeLessThan(1e-4);
    }
  });

  it('round-trips an UNCLIPPED linear colour through forward then inverse', () => {
    // ACES clamps at 1, so x above the clip point has no inverse by construction; the sea's
    // midtones sit below it (the glint is the documented loss).
    for (let x = 0.05; x <= 1.0; x *= 1.7) {
      const v: [number, number, number] = [x, x * 0.6, x * 0.3];
      const back = acesInverse(acesForward(v, 1), 1);
      for (let c = 0; c < 3; c++) {
        expect(Math.abs(back[c]! - v[c]!) / v[c]!).toBeLessThan(1e-3);
      }
    }
  });

  it('round-trips SATURATED display colours (negative components kept)', () => {
    // P6b: the material writes these into three's HalfFloat output buffer, where the canvas
    // pass multiplies by ACESInputMat again and the negative component cancels exactly. The
    // earlier `clamp(..., 0)` was the beige bug: teal's inverse has a negative red.
    const cases: [number, number, number][] = [
      [0.02, 0.25, 0.3],   // the sea's teal
      [0.9, 0.05, 0.05],   // saturated warm (its inverse green is negative)
      [0.05, 0.3, 0.6],    // deep blue
      [0.5, 0.45, 0.25]
    ];
    for (const s of cases) {
      const back = acesForward(acesInverse(s, 1), 1);
      for (let c = 0; c < 3; c++) expect(Math.abs(back[c]! - s[c]!)).toBeLessThan(1e-4);
    }
  });

  it('inverts the exposure the canvas applies', () => {
    const s: [number, number, number] = [0.4, 0.35, 0.3];
    for (const e of [0.6, 1, 1.7]) {
      const back = acesForward(acesInverse(s, e), e);
      for (let c = 0; c < 3; c++) expect(Math.abs(back[c]! - s[c]!)).toBeLessThan(1e-4);
    }
  });

  it('invert3 is a real inverse', () => {
    const m = [2, 0, 1, 1, 3, 0, 0, 1, 4];
    const inv = invert3(m);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const dot = m[r]! * inv[c * 3]! + m[3 + r]! * inv[c * 3 + 1]! + m[6 + r]! * inv[c * 3 + 2]!;
        expect(Math.abs(dot - (r === c ? 1 : 0))).toBeLessThan(1e-9);
      }
    }
  });
});
