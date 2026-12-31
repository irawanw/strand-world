/* lodProbeTree3d.ts (P2a `?tree3d=1`) - the tree3d side of the LOD probe:
 * "is this bucket a tree3d draw", and the CPU mirror of the shader's DRAWN
 * LEAF FRACTION g = min(t3KeepF, t3Cap) (tree.vert.glsl). The uniforms are the
 * source of truth; `leafKeepF`/`leafCapEff` (lod/tree3d.ts) are the same
 * maths the shader performs, fed from uLeafCurve/uLeafTune/uLeafCap.
 *
 * Why the probe tracks g and not "keep": on this path nothing dithers and no
 * bucket flip changes the crown (the three buckets are prefixes of ONE rank
 * order), so the only thing that can read as a form change is g falling
 * noticeably between two consecutive samples. */
import type * as THREE from 'three';
import { TREE3D_V1, leafCapEff, leafKeepF, type Tree3dTuning } from '../lod/tree3d';

/** The biggest per-frame fall of the drawn leaf fraction that is still smooth
 * (rankBand 0.05 spread over tens of metres of flight). */
export const LEAF_JUMP_EPS = 0.02;

/** A FORM FLIP is a fall of g that continuous thinning cannot explain. g may
 * only fall as fast as its steepest ramp lets it: the near cap ramp is the
 * worst slope in the whole rule (0.65 of g over 40 m = 0.016 per metre), so a
 * fall beyond `LEAF_JUMP_EPS + 0.05/m x |change of the tree's distance|` (3x
 * the worst slope, so even a 20 fps frame cannot produce one) is a snap - a
 * tree that changed FORM, not a crown thinning. Counting raw per-sample deltas
 * instead would flag the designed ramp itself and depend on the frame rate.
 * `flownM` may be negative (flying toward the tree raises g just as fast). */
export const leafJumpFlip = (jump: number, flownM: number): boolean =>
  jump > LEAF_JUMP_EPS + 0.05 * Math.abs(flownM);

export const tree3dArmed = (material: THREE.ShaderMaterial): boolean =>
  (material.defines ?? {}).TREE3D !== undefined;

/** g for one instance in one tree3d bucket, read from that bucket's uniforms. */
export function tree3dFrac(
  material: THREE.ShaderMaterial,
  x: number,
  z: number,
  camX: number,
  camZ: number
): number {
  const u = material.uniforms ?? {};
  const c = (u.uLeafCurve as { value: { x: number; y: number; z: number; w: number } } | undefined)?.value;
  const t = (u.uLeafTune as { value: { x: number; y: number } } | undefined)?.value;
  const cap = (u.uLeafCap as { value: { x: number; y: number; z: number; w: number } } | undefined)?.value;
  if (!c || !t || !cap) return 0;
  const tuning: Tree3dTuning = {
    ...TREE3D_V1, fullM: c.x, midM: c.y, farF_M: c.z, midF: t.x, farF: t.y
  };
  const d = Math.hypot(x - camX, z - camZ);
  return Math.min(leafKeepF(d, tuning, c.w), leafCapEff(d, cap.x, cap.y, cap.z, cap.w));
}
