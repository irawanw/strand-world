/* farSwardTsl.ts - where the blades hand the meadow over to the painted ground.
 * Purpose: the share of the turf the blade field covers at a view depth; the ground paints
 * the rest (groundSurfaceTsl.ts groundMeadowTsl).
 * Inputs: view depth, the shared (r0, farM, fadeM) uniform. Outputs: cover 0..1.
 * Invariants: the same curve as the CPU grassShare, or a ring shows at the hand-over.
 * How to change safely: change both twins in one commit. */
import { Fn, clamp, float, max } from 'three/tsl';
import type { Node } from 'three/webgpu';

/**
 * The blade field's own cover curve, the CPU grassShare twin: full inside r0,
 * inverse-square (r0/d)^2 past it (area: the count per m^2 falls as the
 * screen area of a blade does), dissolved to 0 over the last fadeM before
 * farM - exactly the (r0, farM, fadeM) triple grassSystem writes for the
 * blades, so ground and blades hand over at the same place.
 */
export const bladeCoverTsl = Fn(([d, cover]: [Node<'float'>, Node<'vec3'>]) => {
  const share = clamp(cover.x.mul(cover.x).div(max(d.mul(d), float(1e-3))), 0, 1);
  return share.mul(clamp(cover.y.sub(d).div(max(cover.z, float(1e-3))), 0, 1));
}, { d: 'float', cover: 'vec3', return: 'float' });
