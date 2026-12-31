/* woodLevels.ts - OAK3-LOD L2c: wood detail as a drawRange PREFIX of one radius-sorted index.
 * Purpose: at 90 m every chain thinner than ~3 cm is sub-pixel. Sorting triangles by their
 *  smallest node radius lets a level be one prefix count - no second mesh, no second material,
 *  one bark draw per pass, and the shadow pass reuses the same prefix.
 * Inputs: the tube geometry (has a `vnode` vertex->node map) and each node's pipe radius.
 * Outputs: index prefixes for the given radius thresholds (thick triangles first).
 * Invariants: a prefix draws whole chains in radius order; no triangle is half-drawn.
 * How to change safely: thresholds come from the pixel rule in the caller, never hard-coded here. */
import * as THREE from 'three';

export function buildWoodLevels(geo: THREE.BufferGeometry, radius: Float32Array,
  thresholds: readonly number[]): THREE.BufferAttribute[] {
  const idx = geo.getIndex();
  const vnode = geo.getAttribute('vnode');
  if (!idx || !vnode) return [];
  const nTri = Math.floor(idx.count / 3);
  const tris: Array<[number, number, number, number]> = new Array(nTri);
  for (let t = 0; t < nTri; t++) {
    const a = idx.getX(t * 3)!, b = idx.getX(t * 3 + 1)!, c = idx.getX(t * 3 + 2)!;
    const r = Math.min(radius[vnode.getX(a)] ?? 0, radius[vnode.getX(b)] ?? 0, radius[vnode.getX(c)] ?? 0);
    tris[t] = [a, b, c, r];
  }
  tris.sort((p, q) => q[3] - p[3]); // thick first
  // F1.9 kept-tri table (one line per build): what each candidate radius threshold keeps
  console.info(`[woodLevels] tris=${nTri} ` + [0, 0.003, 0.005, 0.01, 0.02, 0.04, 0.07]
    .map((t) => { let k = 0; while (k < nTri && tris[k]![3] >= t) k++; return `${t}:${k}`; }).join(' '));
  const out: THREE.BufferAttribute[] = [];
  for (const minR of [0, ...thresholds]) {
    let keep = 0;
    while (keep < nTri && tris[keep]![3] >= minR) keep++;
    const arr = new Uint32Array(keep * 3);
    for (let t = 0; t < keep; t++) {
      arr[t * 3] = tris[t]![0]; arr[t * 3 + 1] = tris[t]![1]; arr[t * 3 + 2] = tris[t]![2];
    }
    out.push(new THREE.BufferAttribute(arr, 1));
  }
  return out;
}
