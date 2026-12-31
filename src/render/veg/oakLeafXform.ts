/* oakLeafXform.ts - X8 ADDENDUM 9.2: the 3x4 transform of one stand-mesh leaf, for SI's
 * .mtree contract (one leaf-template mesh + one part per leaf). The STAND crown is built by
 * render/veg/mergedLeaves.ts bakeMergedLeaves(), whose placement is the RAW basis:
 *   p = it.p + lx*(u*size) + ly*(axis*size) + lz*(face*size)
 * with the template from leafTemplate(tierRow(blade, 1)). This module uses exactly those
 * numbers - no heading/roll/spray (that is the instanced hero path, not the merged stand mesh).
 * Output: row-major 3x4 (m[row*4+col], translation at m[3,7,11]), matching accel.mat4FromXform.
 * How to change safely: forestMtree.test.ts compares xform*tmpl.pos to bakeMergedLeaves vertices
 * for 1000 leaves within 1 mm; keep that gate green. */
import { hash12 } from './oakLeaf';
import type { OakLeaf3d } from '../../config/oakLab';

/** Only these placement fields are used (LeafInstance is structurally compatible). */
export interface LeafPlacement {
  readonly p: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
  readonly face: readonly [number, number, number];
  readonly u: readonly [number, number, number];
  readonly size: number;
}

export function leafInstanceXform(it: LeafPlacement, blade: OakLeaf3d): Float32Array {
  // The ONE jitter bakeMergedLeaves applies: h3 from the leaf's own position.
  const h3 = hash12(it.p[1] * 17.3 + it.p[2], it.p[0] * 9.1 - it.p[2] * 3.3);
  const s = (it.size ?? blade.leafM * blade.size) * (1 + blade.sizeJitter * (h3 - 0.5) * 2);
  return new Float32Array([
    it.u[0]! * s, it.u[1]! * s, it.u[2]! * s, it.p[0]!,
    it.axis[0]! * s, it.axis[1]! * s, it.axis[2]! * s, it.p[1]!,
    it.face[0]! * s, it.face[1]! * s, it.face[2]! * s, it.p[2]!
  ]);
}
