/* radii.ts - the pipe model (OAK3 step 2, TREE_ARCH §4): one pass, after growth.
 *
 * r^pipeN = r_main^pipeN + r_lat^pipeN, walked from the TIPS down (children always have larger
 * indices than their parent, so ONE reverse index pass is the whole topological order - no
 * recursion, no child lists). A node with no children is a terminal internode: r = tipRadiusM.
 * This is what makes a thin twig that carries a big subtree thick at its base (the A2 fix: the
 * old pipeline floored radii to hide the absence of this pass) and what makes shedding thin the
 * hub it hangs on: fewer children -> less pipe -> smaller r, no special case.
 *
 * Radii is a NEW side array (types.ts contract), never a Metamer field: it is the output of a
 * pass, not of growth, and re-running growth does not invalidate the skeleton.
 *
 * Invariants: r.length === sk.m.length; r is strictly > 0 for every metamer; a node with one
 * child has EXACTLY that child's radius (the sum would drift in float otherwise); with pipeN 2
 * two equal children give sqrt(2) * r_child; deeper nodes are never thinner than their children.
 *
 * How to change safely: pipeN 2.0-2.5 (row value); lower N thickens hubs less. If a shed stub
 * policy (O4) ever needs the radius at a former branch point, read it from the child that
 * survives - do not resurrect the shed metamer here. */
import type { Radii, Skeleton } from './types';

/** Radius knobs; a slice of the species row (src/config/trees/). */
export interface RadiiRow {
  /** the exponent of the pipe model: r^N adds across children. */
  pipeN: number;
  /** the radius of a terminal internode, metres. */
  tipRadiusM: number;
}

export function pipeRadii(sk: Skeleton, row: RadiiRow): Radii {
  const n = sk.m.length;
  const r = new Float32Array(n);
  const p = row.pipeN > 0 ? row.pipeN : 2;
  for (let i = n - 1; i >= 0; i--) {
    const mm = sk.m[i]!;
    const rm = mm.main >= 0 ? r[mm.main]! : 0;
    const rl = mm.lat >= 0 ? r[mm.lat]! : 0;
    if (rm === 0 && rl === 0) r[i] = row.tipRadiusM;
    else if (rl === 0) r[i] = rm; // one child: exactly the child's pipe (float-exact)
    else if (rm === 0) r[i] = rl;
    else r[i] = Math.pow(Math.pow(rm, p) + Math.pow(rl, p), 1 / p);
  }
  return { r };
}
