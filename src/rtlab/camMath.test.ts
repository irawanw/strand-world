/* camMath.test.ts - 4.10 correctness: raster and pass-C share ONE camera matrix.
 * A world point projected to a pixel and reconstructed through invViewProj must land back
 * on the point (the shader's ray construction is exactly this unprojection).
 */
import { describe, it, expect } from 'vitest';
import { makeCam, project, type CamMat } from './camMath';

const W = 1286, H = 724;
const POSES: [number, number, number, number, number][] = [
  [-1800, 1.7, -3990, -0.6, -0.05],
  [-1835, 1.7, -3980, 0.2, 0.05],
  [-1820, 100, -4000, 0, -1.25], // real worldPoc aerial (required gate cam)
  [-1850, 2, -4000, -0.5, 0]
];

function unproject(c: CamMat, px: number, py: number, ndcZ: number): [number, number, number] {
  const ndcX = px / W * 2 - 1, ndcY = 1 - py / H * 2;
  const m = c.invViewProj;
  const o = [0, 1, 2].map((r) => m[r]! * ndcX + m[4 + r]! * ndcY + m[8 + r]! * ndcZ + m[12 + r]!);
  const w = m[3]! * ndcX + m[7]! * ndcY + m[11]! * ndcZ + m[15]!;
  return [o[0]! / w, o[1]! / w, o[2]! / w];
}

describe('camMath', () => {
  it('uses a 70-degree vertical FOV (makePerspective bounds at the near plane)', () => {
    const c = makeCam([0, 0, 0, 0, 0], W, H);
    // Standard perspective: element [0] = near / right = 1 / (tan(35°)*aspect).
    const expected = 1 / (Math.tan(70 * Math.PI / 360) * (W / H));
    expect(c.viewProj[0]!).toBeCloseTo(expected, 3);
    expect(c.viewProj[5]!).toBeCloseTo(1 / Math.tan(70 * Math.PI / 360), 3);
  });

  it('project -> unproject recovers the world point at every pose', () => {
    for (const pose of POSES) {
      const c = makeCam(pose, W, H);
      const p: [number, number, number] = [pose[0]! + 3, 6, pose[2]! - 40];
      const [px, py, z] = project(c, p, W, H);
      const back = unproject(c, px, py, z);
      const dist = Math.hypot(p[0] - pose[0]!, p[1] - pose[1]!, p[2] - pose[2]!);
      const tol = Math.max(0.25, 0.004 * dist);
      expect(Math.abs(back[0]! - p[0])).toBeLessThan(tol);
      expect(Math.abs(back[1]! - p[1])).toBeLessThan(tol);
      expect(Math.abs(back[2]! - p[2])).toBeLessThan(tol);
    }
  });

  it('aerial pose projects a point along its look direction into the image', () => {
    const c = makeCam(POSES[2]!, W, H);
    const [ex, ey, ez, yaw, pitch] = POSES[2]!;
    // Point 100 m along the exact view ray — always inside the frustum at any FOV.
    const cp = Math.cos(pitch!), sp = Math.sin(pitch!), cy = Math.cos(yaw!), sy = Math.sin(yaw!);
    const p: [number, number, number] = [ex! - sy * cp * 100, ey! + sp * 100, ez! - cy * cp * 100];
    const [px, py, z] = project(c, p, W, H);
    expect(px).toBeGreaterThan(0); expect(px).toBeLessThan(W);
    expect(py).toBeGreaterThan(0); expect(py).toBeLessThan(H);
    expect(z).toBeGreaterThan(0); expect(z).toBeLessThanOrEqual(1.01);
  });
});
