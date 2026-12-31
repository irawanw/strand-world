/* windAxes.ts - OAK4 Step C1: the Pivot-Painter axis table for hierarchical wind.
 * Purpose: turn a built ChainSet (parent-first node arrays) into a flat axis table the GPU
 *   pose pass can walk root -> tip. One axis = a maximal run of nodes at one level (a lateral
 *   starts a new axis), matching the tube builder's own chain notion. Three RGBA32F texels
 *   per axis: t0 = (pivot.xyz, parentAxis), t1 = (dir.xyz, lengthM), t2 = (radius, level,
 *   attachS, hash01). The hierarchy walk (<= 8 steps) then happens in the pose FRAGMENT pass,
 *   once per axis per phase copy, not per vertex (Pivot Painter / GPU Gems 3 ch.16).
 * Inputs: a ChainSet. Outputs: WindAxes { count, nodeAxis, rest } — pure data, no three.js.
 * Invariants: parent[i] < i (metamers grow parent-first) — asserted; nodeAxis is total
 *   (every node maps to an axis); rest is finite; deterministic (hash01 of the axis id).
 * How to change safely: the texel layout is the CPU<->GPU contract with windPose.frag.glsl;
 *   change both in one commit and rerun windAxes.test.ts. */
/** The node-array fields the axis walk needs. Both `ChainSet` (built from a Skeleton)
 *  and `SCResult` (the grown tree the mesh is built from) satisfy this structurally. */
export interface AxisSource {
  count: number;
  pos: Float32Array;
  parent: Int32Array;
  radius: Float32Array;
  level: Uint16Array;
}

export interface WindAxes {
  /** number of axes (== number of head nodes). */
  count: number;
  /** node index -> axis id (-1 never: every node belongs to an axis). */
  nodeAxis: Int32Array;
  /** count * 12 floats: 3 RGBA texels per axis (see header). */
  rest: Float32Array;
}

/** Deterministic 0..1 hash of an integer axis id (core/rng spirit, no Math.random). */
export function axisHash01(a: number): number {
  let h = (a | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Where a child attaches along its parent axis (0 at the parent pivot, 1 at its tip).
 *  Used only as metadata (t2.z); the pose pass inherits the parent's full transform. */
function attachAlongParent(cs: AxisSource, rest: Float32Array, parent: number, px: number, py: number, pz: number): number {
  if (parent < 0) return 0;
  const di = parent * 12;
  const dx = rest[di + 4]!, dy = rest[di + 5]!, dz = rest[di + 6]!, len = rest[di + 7]!;
  if (len <= 1e-6) return 0;
  const ox = px - rest[di]!, oy = py - rest[di + 1]!, oz = pz - rest[di + 2]!;
  return Math.max(0, Math.min(1, (ox * dx + oy * dy + oz * dz) / (len * len)));
}

export function buildWindAxes(cs: AxisSource): WindAxes {
  const nodeAxis = new Int32Array(cs.count).fill(-1);
  const head: number[] = [], last: number[] = [], parentAxis: number[] = [];
  for (let i = 0; i < cs.count; i++) {
    const p = cs.parent[i]!;
    if (p >= i) throw new Error(`buildWindAxes: node ${i} has parent ${p} (not parent-first)`);
    const isHead = p < 0 || cs.level[i] !== cs.level[p]!;
    if (isHead) {
      head.push(i);
      // root axis parents to ITSELF: the pose pass breaks its walk on `p == c`.
      parentAxis.push(p < 0 ? head.length - 1 : nodeAxis[p]!);
      last.push(i);
    } else {
      last[last.length - 1] = i;
    }
    nodeAxis[i] = head.length - 1;
  }
  const rest = new Float32Array(head.length * 12);
  head.forEach((h, a) => {
    const p = cs.parent[h]!;
    const pv = p < 0 ? h : p; // root's pivot is itself (no parent to attach to)
    const px = cs.pos[pv * 3]!, py = cs.pos[pv * 3 + 1]!, pz = cs.pos[pv * 3 + 2]!;
    const e = last[a]!;
    const dx = cs.pos[e * 3]! - px, dy = cs.pos[e * 3 + 1]! - py, dz = cs.pos[e * 3 + 2]! - pz;
    const L = Math.max(1e-3, Math.hypot(dx, dy, dz));
    const parent = parentAxis[a]!;
    const o = a * 12;
    rest.set([
      px, py, pz, parent,
      dx / L, dy / L, dz / L, L,
      cs.radius[h]!, cs.level[h]!, 0, axisHash01(a)
    ], o);
    rest[o + 10] = attachAlongParent(cs, rest, parent, px, py, pz);
  });
  return { count: head.length, nodeAxis, rest };
}

/** CPU mirror of the pose pass's axis lookup (used by the attach-distance gate). */
export function axisTexel(a: number, k: 0 | 1 | 2, texW: number): readonly [number, number] {
  const idx = a * 3 + k;
  return [idx % (texW * 3), Math.floor(idx / (texW * 3))];
}
