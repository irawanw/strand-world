/* ditherTsl.ts - the 4x4 ordered dither shared by the blade and forb cards.
 * Purpose: both families cut a leaf/head silhouette with lib/dither.glsl's
 * bayer4; one implementation keeps the two thresholds identical.
 * Inputs: pixel coordinate in TSL. Outputs: threshold in 0..1.
 * How to change safely: keep in step with lib/dither.glsl. */
import type { Node } from 'three/webgpu';
import { floor } from 'three/tsl';

/** Branchless 4x4 Bayer threshold (lib/dither.glsl bayer4). */
export function bayer4(px: Node<'vec2'>): Node<'float'> {
  const i = floor(px.mod(4));
  const lo = i.mod(2), hi = floor(i.div(2));
  const a = lo.x.mul(2).add(lo.y.mul(3)).mod(4);
  const b = hi.x.mul(2).add(hi.y.mul(3)).mod(4);
  return a.mul(4).add(b).add(0.5).div(16);
}
