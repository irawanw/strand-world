/* allocate.ts - one growth year's resource allocation (OAK3 step 1b): the light/space a bud
 * won (budEnv's Q) is summed basipetally into every metamer, then vigour v is shared
 * acropetally by Borchert-Honda apical dominance, exactly as in Palubicki et al. 2009 §3.3.
 *
 * Two passes, both O(n) with no sorting (invariant 3 does that):
 *  q (reverse walk):  q[m] = Q_apical + Q_lateral + q[main] + q[lat], plus row.leafMass at a
 *      metamer with NO live buds AND no children (a leaf-bearing tip that lost its buds -
 *      the O2 leaf-mass row, default 0, so the plain paper form is what steps 1-2 test; an
 *      inner node whose buds simply BECAME main and lat must not collect it). The sum is what
 *      tells a node how much of the crown lives beyond it.
 *  v (forward walk):  v_root = alpha * q_root; at each metamer the MAIN SIDE is the main child
 *      if there is one, ELSE the apical bud itself, and the LATERAL SIDE is the lat child if
 *      there is one, ELSE the lateral bud (Palubicki §3.3 - the buds are the leaves of the
 *      allocation tree; a tip's shoot can only grow if its bud receives vigour there). With
 *      Qm, Ql the two sides' worth and d = lambda*Qm + (1-lambda)*Ql:
 *          v_main = v * lambda * Qm / d,  v_lat = v * (1 - lambda) * Ql / d.
 *      A side that is a child metamer gets .v; a side that is a bud gets vBudA/vBudL, which
 *      extend reads together with BudEnv's V. d = 0 (both sides in shade) gives BOTH 0 - the
 *      branch goes dormant, and it must never produce NaN. lambda = 1 hands the lateral 0
 *      (total dominance); lambda = 0 hands the apical 0 (the lateral takes over - a re-leader,
 *      which is also what shedding a leader will do in step 2).
 *
 * Inputs: Skeleton (allocate OWNS the q and v fields; no other stage writes them), the year's
 * BudEnv, the row. Output: BudVigour - vBudA/vBudL per metamer, the buds' share of v (side
 * arrays, per-year data, NOT Metamer fields). q and v are written in place; geometry is not.
 *
 * Invariants: q >= 0 everywhere; v >= 0; v_root = alpha * q_root; whenever d > 0 the two sides
 * take the parent's vigour EXACTLY (v_main + v_lat = v; a lone side takes all of it), so the
 * conservation law the gates read is SUM(vBudA) + SUM(vBudL) = alpha * q_root when every d > 0;
 * d = 0 gives 0, not NaN; a second call with the same inputs writes the same values
 * (q is recomputed from env, never accumulated).
 *
 * How to change safely: the walks depend on invariant 3 (parent < index) - keep it. leafMass
 * applies only where BOTH buds are dead AND both children are absent, so it never double-counts
 * with a bud's Q or a subtree's q. Keep this stage free of geometry and of the year counter
 * (that is a side array, per types.ts). */
import type { BudEnv } from './budEnv';
import type { Skeleton } from './types';

/** The allocation knobs; a subset of the species row (src/config/trees/ in step 2). */
export interface AllocateRow {
  /** root vigour per unit of its own q: v_root = alpha * q_root. */
  alpha: number;
  /** apical dominance, 0..1, PER HOST ORDER (OAK3-2d): the share of the split weighted to the
   * apical side. An open-grown oak is EXCURRENT when young - a high byOrder[0] keeps ONE
   * leader, so early laterals stay small and the shadow grid sheds them (that is the bole) -
   * and spreads late: from decurrentFromYear the order-0 split relaxes to lateLambda0. */
  lambda: LambdaRow;
  /** Q added at a tip with NO live buds AND no children (O2). 0 = the paper's plain form. */
  leafMass: number;
}

/** lambda as a row: one value per order, plus the young-leader -> spreading-crown switch. */
export interface LambdaRow {
  /** byOrder[k] serves host metamer of order k (clamped to the last entry). */
  byOrder: number[];
  /** the year the trunk axis (order 0) stops being a strict leader. */
  decurrentFromYear: number;
  /** order-0 lambda from decurrentFromYear on: weaker dominance, the crown broadens. */
  lateLambda0: number;
}

/** The split weight for a host metamer of `order` grown in `year`. */
export function lambdaFor(l: LambdaRow, order: number, year: number): number {
  const o = Math.min(Math.max(0, order), l.byOrder.length - 1);
  if (o === 0 && year >= l.decurrentFromYear) return l.lateLambda0;
  return l.byOrder[o] ?? 0.5;
}

/** What each metamer's two buds may spend this year. Per-year data: a side array, not a
 * Metamer field - extend reads it together with BudEnv's V, and it is stale next year. */
export interface BudVigour {
  vBudA: Float32Array;
  vBudL: Float32Array;
}

/** Write this year's q (basipetal) and v (acropetal) into the skeleton; return the buds' v.
 * `year` selects the per-order lambda (the young-leader switch, lambdaFor); default 0 = the
 * strict-leader end, which keeps the paper-form unit tests year-free. */
export function allocate(sk: Skeleton, env: BudEnv, row: AllocateRow, year = 0): BudVigour {
  const n = sk.m.length;
  const vBudA = new Float32Array(n);
  const vBudL = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const mm = sk.m[i]!;
    let q = (env.qA[i] ?? 0) + (env.qL[i] ?? 0);
    if (!mm.apicalAlive && !mm.latAlive && mm.main < 0 && mm.lat < 0) q += row.leafMass;
    if (mm.main >= 0) q += sk.m[mm.main]!.q;
    if (mm.lat >= 0) q += sk.m[mm.lat]!.q;
    mm.q = q;
  }
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.parent === -1) mm.v = row.alpha * mm.q;
    const lam = lambdaFor(row.lambda, mm.order, year);
    const qm = mm.main >= 0 ? sk.m[mm.main]!.q : (mm.apicalAlive ? env.qA[i] ?? 0 : 0);
    const ql = mm.lat >= 0 ? sk.m[mm.lat]!.q : (mm.latAlive ? env.qL[i] ?? 0 : 0);
    const d = lam * qm + (1 - lam) * ql;
    const vm = d > 0 ? (mm.v * lam * qm) / d : 0;
    const vl = d > 0 ? (mm.v * (1 - lam) * ql) / d : 0;
    if (mm.main >= 0) sk.m[mm.main]!.v = vm; else vBudA[i] = vm;
    if (mm.lat >= 0) sk.m[mm.lat]!.v = vl; else vBudL[i] = vl;
  }
  return { vBudA, vBudL };
}
