/* nodeCull.test.ts - the P2.0a regression: a level camera must keep the nodes
 * it looks across. The old cull used the template's bounding sphere - centre
 * (node centre, y = 0), radius size * 0.71 - which put a 700 m chunk at sea
 * level. A fine (64 m) node's sphere then reaches only 45 m above y = 0, while
 * the bottom frustum plane of a 60 deg camera at 760 m sits at 760 - 0.577*d:
 * above 45 m for every node closer than ~1.2 km. Those nodes ARE in view (their
 * ground is above the plane), so the old test deleted the ground the camera
 * looked across and left hanging skirts; the far rings survived because their
 * own spheres are hundreds of metres tall. These cases pin both halves: the box
 * keeps what is in view, and still culls what is not. */
import { describe, expect, it } from 'vitest';
import { Box3, Frustum, Matrix4, PerspectiveCamera, Sphere, Vector3 } from 'three';
import { nodeCullBox, nodeIntersectsFrustum } from './nodeCull';
import type { LodNode } from './quadtree';

const SKIRT = 0.125; // LOD_V1.skirtFactor
const YAW = 4.32; // the fly_level pose: forward = (-sin yaw, -cos yaw)
const EYE = { x: -2000, y: 759.9, z: 2250 }; // 60 m above a 700 m flank

/** The fly_level shot pose: pitch 0 (horizon at the vertical middle). */
function levelFrustum(): Frustum {
  const cam = new PerspectiveCamera(60, 1280 / 720, 0.1, 20000);
  cam.position.set(EYE.x, EYE.y, EYE.z);
  cam.lookAt(new Vector3(EYE.x - Math.sin(YAW) * 100, EYE.y, EYE.z - Math.cos(YAW) * 100));
  cam.updateMatrixWorld();
  const frustum = new Frustum();
  frustum.setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
  );
  return frustum;
}

/** A 64 m node whose centre is `distance` metres along the view axis. */
function aheadNode(distance: number): LodNode {
  const cx = EYE.x - Math.sin(YAW) * distance;
  const cz = EYE.z - Math.cos(YAW) * distance;
  return { level: 8, x: cx - 32, z: cz - 32, size: 64, morph: 0, dist: distance };
}

describe('nodeCull', () => {
  const frustum = levelFrustum();
  const box = new Box3();

  it('extrudes the cull box by the skirt the shader draws', () => {
    const n = aheadNode(1000);
    nodeCullBox(box, n, 300, 460, SKIRT);
    expect(box.min.y).toBeCloseTo(300 - 64 * SKIRT, 5);
    expect(box.max.y).toBeCloseTo(460, 5);
    expect(box.min.x).toBe(n.x);
    expect(box.max.z).toBeCloseTo(n.z + n.size, 5);
  });

  it('keeps the near-and-mid nodes a level camera looks across', () => {
    // 1 km ahead, ground 300-460 m: the bottom frustum plane there is at
    // 760 - 0.577*1000 = 183 m, so this chunk IS in view.
    expect(nodeIntersectsFrustum(frustum, box, aheadNode(1000), 300, 460, SKIRT)).toBe(true);
    // the band just under the horizon line, where the bug showed sky
    expect(nodeIntersectsFrustum(frustum, box, aheadNode(900), 250, 420, SKIRT)).toBe(true);
    // a flank beside the camera that rises above the eye
    expect(nodeIntersectsFrustum(frustum, box, aheadNode(300), 700, 900, SKIRT)).toBe(true);
  });

  it('would have lost exactly those nodes to the old y=0 bounding sphere', () => {
    for (const [d, minY, maxY] of [
      [1000, 300, 460],
      [900, 250, 420],
      [300, 700, 900]
    ] as const) {
      const n = aheadNode(d);
      const legacy = new Sphere(
        new Vector3(n.x + n.size / 2, 0, n.z + n.size / 2),
        n.size * 0.71 // the radius the P1.4b cull used
      );
      expect(
        frustum.intersectsSphere(legacy),
        `the ${d} m node at ${minY}..${maxY} m is one the old sphere test lost`
      ).toBe(false);
    }
  });

  it('still culls what the camera cannot see', () => {
    // behind the eye
    expect(nodeIntersectsFrustum(frustum, box, aheadNode(-1000), 300, 460, SKIRT)).toBe(false);
    // in range but far below the bottom frustum plane (183 m at 1 km)
    expect(nodeIntersectsFrustum(frustum, box, aheadNode(1000), -500, -300, SKIRT)).toBe(false);
    // at the right range but 4 km off to the side (76 deg from the view axis,
    // outside the ~46 deg horizontal half-FOV of a 60 deg / 16:9 camera)
    const off = aheadNode(1000);
    const side = { ...off, x: off.x + Math.cos(YAW) * 4000, z: off.z - Math.sin(YAW) * 4000 };
    expect(nodeIntersectsFrustum(frustum, box, side, 300, 460, SKIRT)).toBe(false);
  });
});
