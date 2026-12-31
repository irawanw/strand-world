/* hemiOct.ts — faithful TS port of SmartImposter shaders/shared.glsl (PR1) frame math.
 * Used by the atlas baker to place each of the N×N hemi-oct camera frames and by the runtime
 * impostor to pick frames. Invariants: hemiOctDecode(cell/(N-1)) is the frame's view direction;
 * frameBasis(f) gives the ortho camera's right/up. Y is the pole (horizon at the grid edge).
 * How to change safely: keep byte-identical to shared.glsl hemiOctDecode / frameBasis. */
import * as THREE from 'three';

/** Inverse of hemiOctDecode (GLSL hemiOctEncode), for the round-trip probe. */
export function hemiOctEncode(d: THREE.Vector3): [number, number] {
  const y = Math.max(d.y, 0);
  const s = Math.abs(d.x) + y + Math.abs(d.z) + 1e-8;
  return [(d.x + d.z) / s * 0.5 + 0.5, (d.x - d.z) / s * 0.5 + 0.5];
}

export function hemiOctDecode(u: number, v: number): THREE.Vector3 {
  const ox = u * 2 - 1, oy = v * 2 - 1;
  const px = (ox + oy) * 0.5, py = (ox - oy) * 0.5;
  const y = 1 - Math.abs(px) - Math.abs(py);
  const len = Math.hypot(px, y, py) || 1;
  return new THREE.Vector3(px / len, y / len, py / len);
}

/** Direction of frame cell (gx,gy) in an N×N hemi-oct grid (frames AT grid vertices). */
export function frameDir(gx: number, gy: number, grid: number): THREE.Vector3 {
  // VERTEX convention (SmartImposter shared.glsl): frames sit at grid vertices g/(N-1),
  // so an N x N atlas holds one real frame per cell (gx,gy) = 0..N-1 - none are padding.
  return hemiOctDecode(gx / (grid - 1), gy / (grid - 1));
}

/** Ortho camera basis: r = normalize(cross(up, f)), u = cross(f, r) (shared.glsl frameBasis). */
export function frameBasis(f: THREE.Vector3): { r: THREE.Vector3; u: THREE.Vector3 } {
  const up = Math.abs(f.y) > 0.999 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const r = new THREE.Vector3().crossVectors(up, f).normalize();
  const u = new THREE.Vector3().crossVectors(f, r);
  return { r, u };
}
