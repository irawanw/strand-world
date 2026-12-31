/* nearDensity.ts - the `?gNearD=1` static near-tier density arm (coverage lever 2).
 * Inside the share curve's full-density disc (r0 = 0.75 x the first tier's
 * distM) every slot of a patch is drawn, so below ~7 m the blade count per m2
 * is capped by the slot count itself: 12288 slots / 64 m2 patch. This arm
 * raises the cap: bladesNear 12288 -> 16384 (the value the density sweep
 * measured at +3.45 ms GPU at hill_near) and scales
 * every tier's slot count by the same factor, so all derived tier boundaries,
 * the share floor and the width compensation stay exactly as configured
 * (grassLayout derives them from ratios). Static and camera-independent: no
 * rebuild, no pop; the extra third costs vertices ONLY where the share is
 * near 1, i.e. the near patches - which is where the coverage gap is.
 * Inputs: none (pure tunable). Output: NEARD_V1 read by grassSystem.
 * Units: slots per 64 m2 patch. Invariant: flag off => the kind is untouched,
 * flags-off golden stays byte-identical.
 * How to change safely: keep bladesNear == tiers[0].blades (the first tier
 * must cover the full-density disc, grassLayout invariant) and scale ALL
 * tiers by the same factor or the tier boundaries shift with the density. */

import type { GrassKindTuning } from '../grass';

export interface NearDensity {
  /** bladesNear (and every tier) is scaled to this slot count */
  slots: number;
}

/** 16384 = 4/3 of the current 12288 (itself 1.5x the old 8192 base); the
 * sweep's measured 2x-of-8192 point, so the cost is known-good territory. */
export const NEARD_V1: NearDensity = {
  slots: 16384
};

/** `?gNearD=1`: apply the density arm to a kind's tuning. Static and
 * camera-independent: no rebuild, no pop; the extra third costs vertices ONLY
 * where the share is near 1 (the near patches). Invariant: ratios are
 * unchanged, so grassLayout's derived tier boundaries, the share floor and the
 * width compensation do not move. */
export function nearGain(c: GrassKindTuning, on: boolean): GrassKindTuning {
  if (!on) return c;
  return {
    ...c,
    bladesNear: NEARD_V1.slots,
    tiers: c.tiers.map((t) => ({
      ...t,
      blades: Math.round((t.blades * NEARD_V1.slots) / c.bladesNear)
    }))
  };
}
