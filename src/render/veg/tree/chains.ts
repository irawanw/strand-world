/* chains.ts - OAK3-4: the skeleton becomes TUBES' input (TREE_ARCH §5, objections O3/O4).
 *
 * Purpose: map Skeleton + Radii onto the node-array shape the EXISTING tube builder
 * (render/veg/scTubes.ts) eats, so the OAK3 tree is judged as a bark mesh, not hairball
 * lines. The mapping is exact, not an approximation: a metamer is a segment whose p0 IS its
 * parent's p1 (attachment by construction), so
 *   node 0    = the root metamer's p0 (the base disc, parent -1),
 *   node i+1  = metamer i's p1, parent = metamer i's parent + 1 (root metamer -> node 0).
 * One axis = the main-chain run from each axis start; the builder's chain notion breaks a
 * chain at every junction and gives each run its own uv rectangle and start ring (O3's join
 * rings stay the builder's own - "start it inside the parent" alone was the SC2b collar bug).
 *
 * Tips (O4): the builder's EXISTING tip skip closes thin twig ends by never ringing them.
 * A tip above the skip gets a 2-ring DOME: two synthetic nodes along its dir, so the tube
 * closes blunt instead of showing an open cylinder - a shed point needs no dome because
 * compaction deletes dead wood entirely (the host axis simply continues; there is no stub).
 * The dome's last ring cannot be thinner than the tip skip (the builder would drop it), so
 * a domed tip ends on a disc of at most `tipSkipM` radius - smaller than one bark texel.
 *
 * Invariants: pure data - no three.js, no clock, no Math.random; the same skeleton in gives
 * the same arrays out. `metamer` (node -> metamer index, -1 for the base disc and dome
 * nodes) is the identity the mesh's `vnode` attribute carries downstream, which is what
 * lets the ring-step and stub gates measure EMITTED vertices (chains.test.ts).
 * How to change safely: keep node i+1 <-> metamer i exact (links and p1 equality); rerun
 * chains.test.ts (gates on the built geometry) and the lab `?sc=mesh&gen=sotm` plates. */
import type { Radii, Skeleton } from './types';

/** Node arrays in the shape veg/scTubes.ts consumes (the caller wraps them in an SCResult). */
export interface ChainSet {
  /** total nodes: 1 base disc + one per metamer + 2 per domed tip. */
  count: number;
  /** xyz per node, count * 3. */
  pos: Float32Array;
  /** parent node index, -1 for the base disc. */
  parent: Int32Array;
  /** metres, from the pipe model (dome nodes: the dome's own profile). */
  radius: Float32Array;
  /** 0 = trunk, 1 = primary limb, ... (dome nodes inherit their tip's). */
  level: Uint16Array;
  /** node -> metamer index; -1 for synthetic nodes. The future `vnode` identity. */
  metamer: Int32Array;
  /** how many tips got the O4 dome (the shot report reads it). */
  domedTips: number;
  /** OAK3-5a rule A.1, per node: 1 = this node carries its PARENT's chain - the thickest surviving
   * child of the parent. The tube builder never makes a carry join a steep cone: the chain follows
   * the thickest child, so a hub whose `main` died (bole top mm 214: 148 mm ring, main a 14 mm
   * shoot, the real successor a 147 mm lateral at 95 deg) continues into WOOD, not a flat cap. */
  carry: Uint8Array;
}

/** Dome profile: ring A sits 0.6 r down the tip dir at 0.45 r, ring B at 1.15 r ends the
 * tube. Radii are floored at the tip skip so the builder actually rings them (see header). */
const DOME_A_T = 0.6;
const DOME_B_T = 1.15;
const DOME_A_FRAC = 0.45;
const DOME_B_FRAC = 0.12;

/** Build the node arrays. `tipSkipM`: the caller's copy of the builder's tip skip
 * (OAK_SC_TUBES_V1.tipSkipFrac x trunk radius); tips at or below it are left for the
 * builder to skip, tips above it get the dome. */
export function buildChains(sk: Skeleton, radii: Radii, tipSkipM: number): ChainSet {
  const n = sk.m.length;
  const skip = Math.max(0, tipSkipM);
  const domed = new Uint8Array(n);
  let domedTips = 0;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    if (mm.main < 0 && mm.lat < 0 && (radii.r[i] ?? 0) > skip) {
      domed[i] = 1;
      domedTips++;
    }
  }
  const count = n === 0 ? 0 : 1 + n + domedTips * 2;
  const pos = new Float32Array(count * 3);
  const parent = new Int32Array(count).fill(-1);
  const radius = new Float32Array(count);
  const level = new Uint16Array(count);
  const metamer = new Int32Array(count).fill(-1);
  if (n === 0) return { count: 0, pos, parent, radius, level, metamer, domedTips: 0, carry: new Uint8Array(0) };
  const root = sk.m[0]!;
  pos[0] = root.p0[0];
  pos[1] = root.p0[1];
  pos[2] = root.p0[2];
  radius[0] = radii.r[0] ?? 0.01;
  const carry = new Uint8Array(count);
  fillMetamerNodes(sk, radii, domed, skip, pos, parent, radius, level, metamer);
  /* Rule A.1 (OAK3-5a, user 17:00 hole + planner 17:13): the thickest surviving child of every
   * node carries that node's chain. The builder honours carry by refusing the steep-cone join
   * for it, which is what keeps the tube flowing through a hub whose `main` was shed or aborted
   * (mm 214: a 95 deg, 147 mm successor at the top of a 148 mm bole). Deterministic: parent order,
   * radius; ties go to the lower node index. */
  const bestChild = new Int32Array(count).fill(-1);
  for (let i = 1; i < count; i++) {
    const p = parent[i]!;
    const best = bestChild[p]!;
    if (best < 0 || radius[i]! > radius[best]!) bestChild[p] = i;
  }
  for (let p = 0; p < count; p++) {
    const b = bestChild[p]!;
    if (b >= 0) carry[b] = 1;
  }
  return { count, pos, parent, radius, level, metamer, domedTips, carry };
}

/** Nodes 1..n (+ dome nodes after them): one per metamer, parents via the +1 shift.
 * Dome nodes are appended at the END (node index of a metamer stays exactly i+1). */
function fillMetamerNodes(
  sk: Skeleton, radii: Radii, domed: Uint8Array, skip: number,
  pos: Float32Array, parent: Int32Array, radius: Float32Array, level: Uint16Array, metamer: Int32Array,
): void {
  const n = sk.m.length;
  let cursor = 1 + n;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const node = i + 1;
    const r = radii.r[i] ?? 0.01;
    pos[node * 3] = mm.p1[0];
    pos[node * 3 + 1] = mm.p1[1];
    pos[node * 3 + 2] = mm.p1[2];
    parent[node] = mm.parent >= 0 ? mm.parent + 1 : 0;
    radius[node] = r;
    level[node] = mm.order;
    metamer[node] = i;
    if (!domed[i]) continue;
    const a = cursor;
    const b = cursor + 1;
    cursor += 2;
    const t = r * DOME_A_T;
    pos[a * 3] = mm.p1[0] + mm.dir[0] * t;
    pos[a * 3 + 1] = mm.p1[1] + mm.dir[1] * t;
    pos[a * 3 + 2] = mm.p1[2] + mm.dir[2] * t;
    parent[a] = node;
    radius[a] = Math.max(r * DOME_A_FRAC, skip * 1.1);
    level[a] = mm.order;
    const t2 = r * DOME_B_T;
    pos[b * 3] = mm.p1[0] + mm.dir[0] * t2;
    pos[b * 3 + 1] = mm.p1[1] + mm.dir[1] * t2;
    pos[b * 3 + 2] = mm.p1[2] + mm.dir[2] * t2;
    parent[b] = a;
    radius[b] = Math.max(r * DOME_B_FRAC, skip * 1.05);
    level[b] = mm.order;
  }
}
