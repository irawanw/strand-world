/* types.ts - the self-organizing-tree-model data contract (OAK3 step 1a).
 *
 * One metamer = one internode + its two buds. It is the ONLY node type the growth model has,
 * and the three invariants below are the reason whole classes of defect are unrepresentable
 * (docs/arch/TREE_ARCH.md §0, §2): tufts and hubs (a node with 47 children), and a second tube
 * growing parallel inside the trunk, cannot be expressed in this structure at all.
 *
 * Inputs/outputs: nothing computes here except the invariant checks. `extend` (step 1c) appends
 * metamers; `allocate` (step 1b) writes q/v; `radii` (step 2) returns a NEW Radii array; the
 * mesh stages read only Skeleton + Radii. Stages are pure: no stage may move a node an earlier
 * stage placed, and none writes into another stage's output.
 *
 * Invariants (each one a unit test, each one checkable in a single forward walk):
 *  1. structure - at most one apical (`main`) and at most one lateral (`lat`) child per
 *     metamer, links are reciprocal, and a lateral child's order is parent.order + 1 (the
 *     apical child keeps its parent's order: it IS the same axis).
 *  2. insertion - a lateral child leaves its parent at branchAngleDeg[childOrder] ± jitterDeg,
 *     never nearer to the parent's dir than minInsertionDeg[childOrder]; with Radii given, the
 *     child's FIRST internode may not run along the parent: the child's p1 must stay at least
 *     r_parent + r_child from the parent's continuation (the parent's own segment AND the
 *     parent's main child's segment). p1, not p0: the lateral bud sits at the parent's p1, so
 *     p0 is always ON the parent's axis - the slab defect is the child's AXIS staying beside
 *     the parent, which is what p1 measures. Applies to lateral children only - the apical
 *     child continues the axis, near-parallel by construction. Two consequences for extend:
 *     the first metamer of a lateral grows along the insertion heading EXACTLY (with its
 *     jitter) - tropism and V steer from that axis's SECOND internode on, or the angle band
 *     fails on correct trees - and its first internode must be long enough to clear the
 *     continuation radius.
 *  3. order - parent < index for every metamer (and children > parent), so every pass is one
 *     forward or one backward walk with no sorting.
 *
 * How to change safely: the checks are the contract's teeth - gates and tests call
 * checkSkeleton(). If you add a field, say who writes it and when; keep Metamer plain data
 * (no methods, no derived caches) so a worker can build it and a test can freeze it. Per-axis
 * bookkeeping that is NOT part of the tree (e.g. the shed year counter) belongs in a side
 * array, not here. */

/** A plain mutable triple (metres, or a unit direction). Kept as a tuple so a hand-built test
 * tree reads like the paper and the SoA switch later is mechanical. */
export type Vec3 = [number, number, number];

/** One internode plus its two buds: the only node type in the model. */
export interface Metamer {
  /** index of the metamer this one grew out of; -1 only at the root. Always < this index. */
  parent: number;
  /** the metamer that continues this axis (its apical child); -1 if none. */
  main: number;
  /** the axillary lateral child; -1 if none. AT MOST ONE - a dominant lateral IS the split. */
  lat: number;
  /** base, world metres: exactly the parent's p1 for BOTH children - the apical and lateral
   * buds both sit at the node, so a child always starts where its parent's internode ends. */
  p0: Vec3;
  /** tip, world metres. The two buds of this metamer sit here. */
  p1: Vec3;
  /** unit growth direction of this internode; parallel to p1 - p0. */
  dir: Vec3;
  /** 0 = trunk, +1 every time a lateral becomes a new axis. */
  order: number;
  /** the growth year this internode was grown in; age for radius, bark and shedding. */
  year: number;
  /** light/space won this year (basipetal sum, step 1b); 0 before allocate has run. */
  q: number;
  /** vigour this year (acropetal Borchert-Honda, step 1b); 0 before allocate has run. */
  v: number;
  /** 2f (bend.ts): LIFETIME cumulative gravity bend of this joint, radians. Wood lignifies: a
   * joint SETS after maxJointBendDeg of total tilt (row physics). Optional because a decoded
   * cache file is a MESH snapshot, not a growth resume point (step 5+). */
  bent?: number;
  /** the apical bud at p1 is alive (grows next year if its vigour suffices). */
  apicalAlive: boolean;
  /** the lateral bud at p1 is alive. A bud whose insertion was REJECTED stays alive and
   * dormant (latAlive true, lat -1): no retry, so the tree never depends on a retry count. */
  latAlive: boolean;
}

/** The whole tree, insertion-ordered (invariant 3 makes that the topological order). */
export interface Skeleton {
  m: Metamer[];
}

/** Per-metamer radius in metres, solved once after growth by the pipe model (step 2).
 * A separate array, never a Metamer field: radii is the output of a pass, not of growth. */
export interface Radii {
  r: Float32Array; // length === skeleton.m.length
}

/** The insertion row invariant 2 checks against; a subset of the species row. Indexed by the
 * CHILD's order, clamped to the row length (deep orders reuse the last entry). */
export interface SkeletonRules {
  /** nominal departure angle of a lateral child, degrees, per child order. */
  branchAngleDeg: number[];
  /** hard floor on the angle between child dir and parent dir, degrees, per child order. */
  minInsertionDeg: number[];
  /** allowed deviation from branchAngleDeg, degrees. */
  jitterDeg: number;
}

const DEG2RAD = Math.PI / 180;
/** slack for float noise in degree/radius comparisons; far below anything the eye sees. */
const EPS = 1e-9;

function finite3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function len3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

/** squared distance from point p to segment a-b (clamped at the ends, so beyond a node the
 * distance to the NODE counts - what "clear of the continuation" needs). */
export function distPointSegSq(px: number, py: number, pz: number, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 <= EPS ? 0 : ((px - a[0]) * abx + (py - a[1]) * aby + (pz - a[2]) * abz) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (a[0] + abx * t), dy = py - (a[1] + aby * t), dz = pz - (a[2] + abz * t);
  return dx * dx + dy * dy + dz * dz;
}

/** angle between two directions in degrees (both normalised inside, so a zero vector - a
 * contract violation the basic checks report anyway - degrades to 0 instead of NaN). */
export function angleBetweenDeg(a: Vec3, b: Vec3): number {
  const la = len3(a), lb = len3(b);
  if (la < 1e-12 || lb < 1e-12) return 0;
  const c = Math.max(-1, Math.min(1, dot3(a, b) / (la * lb)));
  return Math.acos(c) / DEG2RAD;
}

function rowAt(row: number[], order: number): number {
  return row[Math.min(Math.max(0, order), row.length - 1)] ?? 0;
}

/** Invariant 1: at most one child per bud slot, reciprocal links, order arithmetic.
 * Returns human-readable violations ([] = valid). */
export function checkInvariant1(sk: Skeleton): string[] {
  const out: string[] = [];
  const n = sk.m.length;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.main === mm.lat && mm.main >= 0) out.push(`${i}: main and lat are the same metamer`);
    for (const kind of ['main', 'lat'] as const) {
      const c = kind === 'main' ? mm.main : mm.lat;
      if (c < 0) continue;
      const child = sk.m[c];
      if (!child) {
        out.push(`${i}: ${kind} child ${c} is out of range (n = ${n})`);
        continue;
      }
      if (child.parent !== i) out.push(`${i}: ${kind} child ${c} has parent ${child.parent}, not ${i}`);
      const want = kind === 'lat' ? mm.order + 1 : mm.order;
      if (child.order !== want) out.push(`${i}: ${kind} child ${c} has order ${child.order}, want ${want}`);
    }
    if (mm.parent >= 0) {
      const p = sk.m[mm.parent];
      if (!p) out.push(`${mm.parent}: parent of ${mm.parent} is out of range (child ${i})`);
      else if (p.main !== i && p.lat !== i) out.push(`${i}: parent ${mm.parent} does not list it as main or lat`);
    }
  }
  return out;
}

/** Invariant 2: every LATERAL child's insertion angle sits in branchAngleDeg ± jitterDeg, above
 * minInsertionDeg, and (when Radii are given) the child's p1 is clear of the parent's
 * continuation - the parent's own segment and the parent's main child's segment - by
 * r_parent + r_child, so the first internode visibly LEAVES the axis instead of running along
 * it (the slab defect). The apical continuation is exempt from the angle rule by design: it is
 * the axis itself. bandYear (OAK3-2e): when set, only lateral children GROWN that year are
 * checked - the band is a growth-time law, and gravity bending (bend.ts) legitimately rotates
 * old limbs through it afterwards, so re-checking decades-old wood against the birth band is
 * wrong by construction. */
export function checkInvariant2(sk: Skeleton, rules: SkeletonRules, radii?: Radii, bandYear?: number): string[] {
  const out: string[] = [];
  const n = sk.m.length;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const c = mm.lat;
    if (c < 0) continue;
    const child = sk.m[c];
    if (!child) continue; // range reported by invariant 1
    if (bandYear !== undefined && child.year !== bandYear) continue; // bent since: see header
    const order = child.order;
    const ang = angleBetweenDeg(mm.dir, child.dir);
    const floor = rowAt(rules.minInsertionDeg, order);
    const nominal = rowAt(rules.branchAngleDeg, order);
    if (ang < floor - EPS) out.push(`${c}: leaves ${i} at ${ang.toFixed(2)} deg, under minInsertion ${floor}`);
    if (Math.abs(ang - nominal) > rules.jitterDeg + EPS) {
      out.push(`${c}: leaves ${i} at ${ang.toFixed(2)} deg, outside ${nominal} +/- ${rules.jitterDeg}`);
    }
    if (radii) {
      const need = (radii.r[i] ?? 0) + (radii.r[c] ?? 0);
      let off2 = distPointSegSq(child.p1[0], child.p1[1], child.p1[2], mm.p0, mm.p1);
      const mc = mm.main >= 0 ? sk.m[mm.main] : undefined;
      if (mc) off2 = Math.min(off2, distPointSegSq(child.p1[0], child.p1[1], child.p1[2], mc.p0, mc.p1));
      if (off2 < need * need - EPS) {
        out.push(`${c}: its p1 runs along ${i}'s continuation (${Math.sqrt(off2).toFixed(3)} m off the axis, need r_parent + r_child ${need.toFixed(3)} m)`);
      }
    }
  }
  return out;
}

/** Invariant 3: parent < index and children > index, so one forward walk is a topological
 * order and the pipe model / gates never sort. */
export function checkInvariant3(sk: Skeleton): string[] {
  const out: string[] = [];
  for (let i = 0; i < sk.m.length; i++) {
    const mm = sk.m[i]!;
    if (mm.parent >= i) out.push(`${i}: parent ${mm.parent} is not < ${i}`);
    if (mm.main >= 0 && mm.main <= i) out.push(`${i}: main child ${mm.main} is not > ${i}`);
    if (mm.lat >= 0 && mm.lat <= i) out.push(`${i}: lat child ${mm.lat} is not > ${i}`);
  }
  return out;
}

/** The whole contract: basic sanity (one root, unit dirs, p0/p1 consistent with dir, both
 * children start exactly at the parent's tip, q/v are sane numbers) plus invariants 1 and 3.
 * Invariant 2 runs when `opts.rules` is given; its continuation clause needs `opts.radii` too.
 * Returns every violation ([] = valid). Cheap: one pass per check, no allocation per node. */
export function checkSkeleton(sk: Skeleton, opts?: { rules?: SkeletonRules; radii?: Radii; bandYear?: number }): string[] {
  const out: string[] = [];
  const n = sk.m.length;
  if (n === 0) return ['skeleton is empty: a tree has a root metamer'];
  let roots = 0;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.parent === -1) roots++;
    if (!finite3(mm.p0) || !finite3(mm.p1) || !finite3(mm.dir)) out.push(`${i}: non-finite geometry`);
    if (Math.abs(len3(mm.dir) - 1) > 1e-6) out.push(`${i}: dir is not unit`);
    const run = Math.hypot(mm.p1[0] - mm.p0[0], mm.p1[1] - mm.p0[1], mm.p1[2] - mm.p0[2]);
    if (!(run > 1e-9)) out.push(`${i}: zero-length internode`);
    else {
      const along = ((mm.p1[0] - mm.p0[0]) * mm.dir[0] + (mm.p1[1] - mm.p0[1]) * mm.dir[1] + (mm.p1[2] - mm.p0[2]) * mm.dir[2]) / run;
      if (along < 1 - 1e-6) out.push(`${i}: dir is not along p0 -> p1`);
    }
    if (!Number.isInteger(mm.order) || mm.order < 0) out.push(`${i}: order ${mm.order}`);
    if (!Number.isInteger(mm.year) || mm.year < 0) out.push(`${i}: year ${mm.year}`);
    if (!(mm.q >= 0) || !Number.isFinite(mm.q)) out.push(`${i}: q ${mm.q}`);
    if (!(mm.v >= 0) || !Number.isFinite(mm.v)) out.push(`${i}: v ${mm.v}`);
    if (mm.main >= 0) {
      const mc = sk.m[mm.main];
      if (mc && Math.hypot(mc.p0[0] - mm.p1[0], mc.p0[1] - mm.p1[1], mc.p0[2] - mm.p1[2]) > 1e-6) {
        out.push(`${mm.main}: apical child of ${i} does not start at its p1`);
      }
    }
    if (mm.lat >= 0) {
      const lc = sk.m[mm.lat];
      if (lc && Math.hypot(lc.p0[0] - mm.p1[0], lc.p0[1] - mm.p1[1], lc.p0[2] - mm.p1[2]) > 1e-6) {
        out.push(`${mm.lat}: lateral child of ${i} does not start at its p1 (the axillary bud sits at the node)`);
      }
    }
  }
  if (roots !== 1) out.push(`skeleton has ${roots} roots, want exactly 1`);
  if (opts?.radii && opts.radii.r.length !== n) out.push(`radii length ${opts.radii.r.length} !== ${n} metamers`);
  out.push(...checkInvariant1(sk));
  out.push(...checkInvariant3(sk));
  if (opts?.rules) out.push(...checkInvariant2(sk, opts.rules, opts.radii, opts.bandYear));
  return out;
}
