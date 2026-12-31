/* record.test.ts - what a co-location rule is worth at a distance (H5e).
 *
 * What this pins down: the one thing a new field could quietly break, which is
 * every rule that does NOT use it. A rule with no `fromM` must produce the
 * number it always produced, bit for bit, because the shipped forb field and
 * every composition written before H5e are discs - if the band shape merely
 * approximated the disc, the lab would move the world it is not looking at.
 * Then the band itself: silent ON the thing (the bare dirt of a path, where the
 * lip role never grows), peaking in the middle of its reach, silent past it, and
 * `colocatePresence` following the same shape so a site and a gain cannot
 * disagree about where the lip is. */
import { describe, expect, it } from 'vitest';
import { colocateGain, colocatePresence, type CoLocationRule, type HabitatRecord } from './record';

/** A record whose only interesting member is how far it stands from a trail. */
const atTrail = (d: number): HabitatRecord => ({
  moisture: 0.5,
  dryness: 0.5,
  slopeDeg: 10,
  curvature: 0,
  heightM: 100,
  gx: 0,
  gz: 0,
  trailDistM: d,
  rockDistM: Number.POSITIVE_INFINITY,
  bankDistM: Number.POSITIVE_INFINITY,
  hollowDistM: Number.POSITIVE_INFINITY
});

const DISC: CoLocationRule = { near: 'trail', withinM: 2, gain: 4 };
const LIP: CoLocationRule = { near: 'trail', fromM: 0.7, withinM: 2.2, gain: 4 };

describe('co-location rule shape', () => {
  it('is the old disc, term for term, when fromM is absent', () => {
    for (const d of [0, 0.25, 0.7, 1, 1.5, 2, 3, 100]) {
      const near = 1 - Math.min(1, Math.max(0, d / DISC.withinM));
      expect(colocateGain(atTrail(d), [DISC])).toBe(1 + (DISC.gain - 1) * near);
      expect(colocatePresence(atTrail(d), [DISC])).toBe(near);
    }
  });

  it('is silent on the thing a band rule starts away from', () => {
    for (const d of [0, 0.3, LIP.fromM ?? 0]) {
      expect(colocateGain(atTrail(d), [LIP])).toBe(1);
      expect(colocatePresence(atTrail(d), [LIP])).toBe(0);
    }
    expect(colocateGain(atTrail(LIP.withinM), [LIP])).toBe(1);
  });

  it('peaks halfway across the reach and falls back to nothing at the edge', () => {
    const mid = (LIP.fromM ?? 0) + (LIP.withinM - (LIP.fromM ?? 0)) / 2;
    expect(colocateGain(atTrail(mid), [LIP])).toBe(LIP.gain);
    expect(colocatePresence(atTrail(mid), [LIP])).toBe(1);
    const a = colocatePresence(atTrail(mid - 0.4), [LIP]);
    const b = colocatePresence(atTrail(mid + 0.4), [LIP]);
    expect(a).toBeCloseTo(b, 12);
    expect(colocatePresence(atTrail(LIP.withinM + 0.1), [LIP])).toBe(0);
  });

  it('multiplies rules so a band cannot mute a disc it stands next to', () => {
    const mid = (LIP.fromM ?? 0) + (LIP.withinM - (LIP.fromM ?? 0)) / 2;
    expect(colocateGain(atTrail(mid), [DISC, LIP])).toBe(
      colocateGain(atTrail(mid), [DISC]) * colocateGain(atTrail(mid), [LIP])
    );
  });
});
