/* straighten.ts - OAK3-N11c: rigidly stand a grown oak's bole upright.
 * Purpose: the sympodial fork's ~6 deg drift failed the <=3 deg bole-lean size gate. A rigid
 * rotation about the base removes it without changing ANY metamer length or insertion angle.
 * Inputs: the grown skeleton and the final cluster centres (xyz triples, optional).
 * Outputs: both rotated in place; every metamer's dir is recomputed from its p0->p1.
 * Invariants: p0/p1 of parent and child rotate identically, so attachment survives exactly.
 * How to change safely: keep the rotation axis horizontal (cross(up, bole)) and derive the
 * angle from the lowest surviving order-1 limb base - that is the bole, not the 0.5 H leader. */
import type { Skeleton } from './types';

/** Rotate the whole tree about its base so the bole (base -> lowest order-1 limb) is vertical. */
export function straightenBole(sk: Skeleton, clusters: Float32Array | undefined): void {
  let by = Infinity, bx = 0, bz = 0;
  for (let i = 0; i < sk.m.length; i++) {
    const mm = sk.m[i]!;
    if (mm.order === 1 && mm.parent >= 0 && sk.m[mm.parent]!.lat === i && mm.p0[1] < by) {
      by = mm.p0[1]; bx = mm.p0[0]; bz = mm.p0[2];
    }
  }
  const r = Math.hypot(bx, bz);
  if (!Number.isFinite(by) || by <= 1e-6 || r <= 1e-6) return;
  const ang = Math.atan2(r, by);
  const ax = -bz / r, az = bx / r; // axis = cross(up, bole), unit and horizontal
  const c = Math.cos(ang), sn = Math.sin(ang), one = 1 - c;
  // Rodrigues about horizontal unit axis a=(ax,0,az) through the origin:
  // v' = v c + (a x v) s + a (a.v) (1-c).
  const rot = (v: [number, number, number]): void => {
    const x = v[0]!, y = v[1]!, z = v[2]!;
    const dot = ax * x + az * z;
    v[0] = x * c - az * y * sn + ax * dot * one;
    v[1] = y * c + (az * x - ax * z) * sn;
    v[2] = z * c + ax * y * sn + az * dot * one;
  };
  for (const mm of sk.m) { rot(mm.p0); rot(mm.p1); }
  if (clusters) for (let i = 0; i < clusters.length; i += 3) {
    const v: [number, number, number] = [clusters[i]!, clusters[i + 1]!, clusters[i + 2]!];
    rot(v);
    clusters[i] = v[0]; clusters[i + 1] = v[1]; clusters[i + 2] = v[2];
  }
  // dir must stay along p0->p1 for checkSkeleton and the leaf attachment frames.
  for (const mm of sk.m) {
    const dx = mm.p1[0] - mm.p0[0], dy = mm.p1[1] - mm.p0[1], dz = mm.p1[2] - mm.p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    mm.dir[0] = dx / len; mm.dir[1] = dy / len; mm.dir[2] = dz / len;
  }
}
