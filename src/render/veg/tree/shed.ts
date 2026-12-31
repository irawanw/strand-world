/* shed.ts - branch death (OAK3 step 2 / 2e, TREE_ARCH §3.5): low-vigour axes die and are
 * removed, and Stava 2014 low-branch pruning cuts every limb the rising height line passes.
 *
 * An AXIS is a maximal chain of main links: the apical axis starts at the root, every lateral
 * axis starts at a lat child and follows its main chain. Borchert-Honda already decided who is
 * strong; shedding is the long memory - an axis whose resource ratio q(base) / subtree metamer
 * count stays below shedRatio * treeMean (treeMean = root flow / metamers, the tree's own mean
 * capture per internode) for shedYears CONSECUTIVE years loses its connection to the trunk
 * (host.lat = -1, or parent.main = -1 for an apical axis) and the whole subtree becomes
 * unreachable. Low-branch pruning is the short line: order-1 limb bases under
 * lowBranchPruningFactor x current height are cut the same year - the bole clears from below
 * as the tree grows up, which is how open-grown trees (and the paper) get a bole. Order 0
 * never sheds (the trunk is the tree).
 *
 * The removed wood must not linger in the arrays: compactSkeleton runs ONCE at the end of the
 * year, drops every unreachable metamer and remaps parent/main/lat indices. Compaction walks
 * OLD -> NEW in index order, and a parent always has a smaller index than its child, so the
 * invariant parent < index survives the remap. The starve counter is a side array (types.ts
 * rule: per-year data is never a Metamer field); compaction remaps it alongside the links.
 *
 * Invariants: after shed + compact the skeleton is still a single tree rooted at index 0
 * (checkSkeleton invariant 3 holds); an axis cut this year is gone from the same call's output
 * (no half-year ghosts); counters reset on a year above shedRatio (consecutive means
 * consecutive); same skeleton + same q + same state gives the same cuts.
 *
 * How to change safely: subtree counts need the children-first walk - indices guarantee it
 * (parent < index), so ONE reverse pass is exact. If a stub policy (O4) ever keeps a scar, it
 * belongs in the MESH stage reading the shed event list, never as a fake metamer left in the
 * skeleton. */
import { rand } from '../../../core/rng';
import type { Metamer, Skeleton } from './types';

/** Shedding knobs; a slice of the species row (src/config/trees/). */
export interface ShedRow {
  /** fraction of the tree's mean capture per internode an axis must stay above; the line
   * moves WITH the tree (relative), so a dimmed year thins the weak, it does not kill all. */
  shedRatio: number;
  /** consecutive starving years before the axis dies. <= 0 disables shedding. */
  shedYears: number;
  /** Stava 2014 lowBranchPruningFactor: every year, order-1 limbs whose BASE sits below
   * factor x current tree height are pruned at the host, no starvation wait. The line RISES
   * with the tree, so the bole clears itself from below - how open-grown trees self-prune and
   * how the paper gets a bole. 0 disables. */
  lowBranchPruningFactor: number;
  /** OAK3-3 sympodial growth (oak zigzag): yearly probability that a TERMINAL bud of this
   * ORDER (index = order, clamped; index 0 unused - the leader never aborts) dies. The oak
   * values are ~0.3-0.5 above the limbs and lower on the limbs themselves. 0 everywhere
   * keeps the monopodial sticks. */
  apicalAbortP: number[];
}

/** OAK3-3 sympodial takeover (the oak's zigzag): each year a terminal bud of order >= 1 may
 * die (apicalAbortP[order]); the NEAREST lateral axis below it takes over as the axis
 * continuation - the nearest one wins on apical dominance. The takeover moves ONE link
 * (aside.main = aside.lat, aside.lat = -1), so every invariant holds; the aborted stub chain
 * becomes unreachable and this year's compaction removes it. The axis direction kinks at the
 * lateral's insertion-band angle: that is ref10's crooked twig, and it is why a sympodial
 * crown domes instead of stacking straight sides. Returns the number of aborts. */
export function apicalAbort(sk: Skeleton, row: ShedRow, seed: number): number {
  const n = sk.m.length;
  let aborts = 0;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.order < 1 || mm.main >= 0 || !mm.apicalAlive) continue;
    const p = row.apicalAbortP[Math.min(mm.order, row.apicalAbortP.length - 1)] ?? 0;
    if (p <= 0 || rand(seed, i, 2) >= p) continue;
    mm.apicalAlive = false;
    let aside = -1;
    for (let cur = i, step = 0; step < 8; step++) {
      if (sk.m[cur]!.lat >= 0) { aside = cur; break; }
      const par = sk.m[cur]!.parent;
      if (par < 0 || sk.m[par]!.order !== mm.order) break; // off this axis: no lateral, stub stays
      cur = par;
    }
    if (aside >= 0 && sk.m[aside]!.lat >= 0) {
      const a = sk.m[aside]!;
      a.main = a.lat; // the lateral becomes the continuation; the stub chain dies with compaction
      a.lat = -1;
      // The elbow keeps the AXIS character (planner note): the promoted subtree drops one
      // order as a whole, so main-child order == parent order and lat-child order == parent
      // + 1 both hold again inside it. Descendants only ever sit at base order or deeper,
      // so a uniform -1 preserves every relative step; the walk is O(subtree) and takeovers
      // are rare (bounded by apicalAbortP), so this is noise next to the year loop.
      const stack = [a.main];
      while (stack.length > 0) {
        const c = stack.pop()!;
        const cm = sk.m[c]!;
        cm.order -= 1;
        if (cm.main >= 0) stack.push(cm.main);
        if (cm.lat >= 0) stack.push(cm.lat);
      }
    }
    aborts++;
  }
  return aborts;
}

/** Per-metamer consecutive-starve counter, meaningful at axis bases. Allocated by the year
 * loop, owned by it across years; compactSkeleton remaps it when indices move. */
export interface ShedState {
  starve: Int32Array;
}

export function newShedState(n: number): ShedState {
  return { starve: new Int32Array(n) };
}

/** Run one year of death AFTER allocate (q must be current): relative starvation counters
 * (shedRatio x treeMean for shedYears) AND Stava low-branch pruning (limb bases below
 * lowBranchPruningFactor x tree height are cut the year the line passes them). Returns how
 * many axes were cut. Dead wood stays in the arrays until compactSkeleton runs. */
export function shed(sk: Skeleton, row: ShedRow, state: ShedState): number {
  const n = sk.m.length;
  if (n === 0) return 0;
  let cuts = 0;
  // Low-branch pruning (Stava 2014): the line is a fraction of CURRENT height, so it rises
  // as the tree grows and prunes each year's new lowest limbs at the host. Order 1 only:
  // higher orders hang off limbs and go with them when the limb goes.
  if (row.lowBranchPruningFactor > 0) {
    let heightM = 0;
    for (const mm of sk.m) heightM = Math.max(heightM, mm.p1[1]);
    const line = row.lowBranchPruningFactor * heightM;
    for (let i = 0; i < n; i++) {
      const mm = sk.m[i]!;
      if (mm.order !== 1 || mm.parent < 0 || sk.m[mm.parent]!.lat !== i) continue;
      if (mm.p0[1] < line) {
        sk.m[mm.parent]!.lat = -1;
        cuts++;
      }
    }
  }
  if (!(row.shedYears > 0)) return cuts;
  if (state.starve.length < n) {
    const grown = new Int32Array(n);
    grown.set(state.starve);
    state.starve = grown;
  }
  // subtree sizes: children have larger indices, so one reverse pass is exact.
  const count = new Int32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const mm = sk.m[i]!;
    count[i] = 1 + (mm.main >= 0 ? count[mm.main]! : 0) + (mm.lat >= 0 ? count[mm.lat]! : 0);
  }
  // Relative starvation (the paper's competition is relative): an axis starves when its mean
  // capture per internode falls below shedRatio TIMES the tree's own mean (root subtree flow /
  // n = total capture spread over every internode). A fixed line is a cliff - dim the whole
  // crown a notch and every axis crosses it at once (the OAK3-2c crown collapse). Relative,
  // shedding tracks the tree: only the weakest fraction dies, a dimmed crown keeps living.
  const treeMean = (sk.m[0]!.q ?? 0) / n;
  const line = row.shedRatio * treeMean;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const isBase = mm.parent < 0 || sk.m[mm.parent]!.lat === i;
    if (!isBase || mm.order === 0) {
      state.starve[i] = 0; // the apical axis and mid-axis nodes never carry a counter
      continue;
    }
    const ratio = (mm.q ?? 0) / (count[i] ?? 1);
    if (ratio < line) {
      state.starve[i] = (state.starve[i] ?? 0) + 1;
      if (state.starve[i]! >= row.shedYears) {
        sk.m[mm.parent]!.lat = -1; // unreachable from root now; compaction removes it
        state.starve[i] = 0;
        cuts++;
      }
    } else {
      state.starve[i] = 0; // consecutive means consecutive: one good year resets the clock
    }
  }
  return cuts;
}

/** Drop every metamer unreachable from index 0 and remap parent/main/lat in ONE pass pair.
 * Index order is preserved, so parent < index survives. Returns false (arrays untouched)
 * when nothing was unreachable; `state` is optional and remapped when given. `onRemove` sees
 * every dropped metamer (shadow.ts lifts its shade pyramid - death must un-shade the wood
 * under it, or a shed crown keeps the bole in permanent dark forever). */
export function compactSkeleton(sk: Skeleton, state?: ShedState, onRemove?: (mm: Metamer) => void): boolean {
  const n = sk.m.length;
  if (n === 0) return false;
  const map = new Int32Array(n).fill(-1);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    // reachable = the PARENT LISTS it: parent reachable is not enough, or a cut axis (host.lat
    // now -1) would survive as an orphan pointing at a host that no longer claims it.
    if (i === 0 || (mm.parent >= 0 && map[mm.parent]! >= 0 && (sk.m[mm.parent]!.main === i || sk.m[mm.parent]!.lat === i))) map[i] = k++;
  }
  if (k === n) return false;
  const kept: Skeleton['m'] = [];
  for (let i = 0; i < n; i++) {
    if (map[i]! < 0) {
      onRemove?.(sk.m[i]!);
      continue;
    }
    const mm = sk.m[i]!;
    mm.parent = mm.parent >= 0 ? map[mm.parent]! : -1;
    mm.main = mm.main >= 0 ? map[mm.main]! : -1;
    mm.lat = mm.lat >= 0 ? map[mm.lat]! : -1;
    kept.push(mm);
  }
  sk.m = kept;
  if (state) {
    const starve = new Int32Array(k);
    for (let i = 0; i < n; i++) if (map[i]! >= 0) starve[map[i]!] = state.starve[i] ?? 0;
    state.starve = starve;
  }
  return true;
}
