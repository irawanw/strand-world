/* nodeCull.ts - the frustum test one terrain node must pass to be drawn
 * (P2.0a). Extracted from terrainSystem so the invariant is unit-testable.
 *
 * Why it exists: the P1.4b cull used the template geometry's bounding sphere,
 * which is a flat disc in XZ centred on the node at y = 0 with radius
 * size/sqrt(2). Terrain is displaced on the GPU, so that sphere says a node
 * whose ground is 700 m up lives at sea level: with a level camera the bottom
 * frustum plane is above y = 0 for every near-to-mid node, and the ground the
 * camera looks across disappears (mountains on the horizon survived because
 * their own spheres are huge). The fix is a Box3 over the node's XZ square and
 * the height range its chunk actually covers, plus the skirt it extrudes.
 *
 * Inputs: a frustum built from the camera, the node (world XZ + size), the
 * chunk's minY/maxY in metres, and LOD_V1.skirtFactor.
 * Outputs: true when any part of the drawn volume can be on screen.
 * Invariants: conservative - it may keep an invisible node drawn, it must
 * never delete a node that has ground in view. No allocation (the Box3 is the
 * caller's scratch).
 * How to change safely: nodeCull.test.ts pins the level-camera case that
 * regressed; run it after touching the extents. */
import { Box3, Frustum } from 'three';
import type { LodNode } from './quadtree';

/** Fill `box` with the world volume a node draws: its XZ square, the chunk's
 * height range, and the skirt pushed `size * skirtFactor` metres below the
 * lowest vertex (the shader extrudes it to hide LOD-seam cracks). */
export function nodeCullBox(
  box: Box3,
  n: LodNode,
  minY: number,
  maxY: number,
  skirtFactor: number
): Box3 {
  box.min.set(n.x, minY - n.size * skirtFactor, n.z);
  box.max.set(n.x + n.size, maxY, n.z + n.size);
  return box;
}

/** True when the node's drawn volume intersects the frustum. */
export function nodeIntersectsFrustum(
  frustum: Frustum,
  box: Box3,
  n: LodNode,
  minY: number,
  maxY: number,
  skirtFactor: number
): boolean {
  return frustum.intersectsBox(nodeCullBox(box, n, minY, maxY, skirtFactor));
}
