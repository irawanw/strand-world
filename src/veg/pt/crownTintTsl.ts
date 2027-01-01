/* crownTintTsl.ts - the per-tree crown colour multiplier shared by the PT leaf mesh and its
 * impostor (user 12-29: green-yellow-grey variety, slight, mesh and impostor IDENTICAL).
 * Inputs: the tree's yaw in radians (any 2 pi wrap: only sin(n yaw) terms are used).
 * Outputs: a linear-RGB multiplier for the leaf albedo (CROWN_TINT_V1: one-sided toward
 *   yellow/grey, R and G mean-normalised).
 * Invariants: depends on the yaw ONLY, so every renderer of the same tree gets the same tint;
 *   the mesh reads yaw back from its instance matrix (ptPool rotates by -yaw, so column 0 is
 *   (cos yaw, 0, sin yaw)), the impostor from iYaw.
 * How to change safely: edit CROWN_TINT_V1; keep both call sites (ptMaterials leaf colour,
 *   impostorBlendTsl albedo) on this one function, then pair mesh|impostor at one cam. */
import { pageSearch } from '../../core/pageSearch';
import * as T from 'three/tsl';
import type { Node } from 'three/webgpu';
import { CROWN_TINT_V1 as C } from '../../config/canopy';

/** ?tintK=<f> (debug): scale the variety for A/B checks; 1 = CROWN_TINT_V1. */
const K = ((): number => {
  const q = typeof location !== 'undefined' ? new URLSearchParams(pageSearch()).get('tintK') : null;
  const k = q === null ? NaN : Number(q);
  return Number.isFinite(k) && k >= 0 ? k : 1;
})();

export function crownTintTsl(yaw: Node<'float'>): Node<'vec3'> {
  const y = T.sin(yaw.mul(3).add(0.9)).mul(0.5).add(0.5).mul(K);
  const b = T.sin(yaw.mul(5).add(2.3)).mul(0.5).add(0.5).mul(K);
  const v = T.sin(yaw.mul(7).add(4.1));
  const mean = (i: 0 | 1): number => 1 + 0.5 * K * (C.yellow[i] + C.grey[i]);
  const hue = T.vec3(1).add(T.vec3(...C.yellow).mul(y)).add(T.vec3(...C.grey).mul(b))
    .div(T.vec3(mean(0), mean(1), 1));
  return hue.mul(T.float(1).add(v.mul(C.value * K))) as Node<'vec3'>;
}

/** The yaw of an instance from its world matrix (ptPool's -yaw Euler: col0 = (cos, 0, sin)). */
export function yawFromInstanceTsl(col0: Node<'vec3'>): Node<'float'> {
  return T.atan(col0.z, col0.x) as Node<'float'>;
}
