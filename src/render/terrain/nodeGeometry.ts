/* nodeGeometry.ts - the ONE shared geometry every CDLOD node draws (P1.4b).
 * Purpose: a unit 65x65 lattice (x,z in [0,1]) plus a skirt ring around the
 * border. Heights are sampled in the vertex shader from the node's height
 * texture, so all nodes share this geometry; only uniforms differ.
 * Layout: main vertices first (j*65+i), then 4 border rings of 65 skirt
 * vertices (west, east, north, south). aMorph = parent-lattice coords
 * (odd vertices snap to i+1 at morph=1); aSkirt=1 on ring vertices, whose
 * shader position is pushed down by uSkirtH to hide LOD cracks (the frag
 * shades them with the boundary normal texture, so they blend into terrain).
 * Invariants: vertex count = 65*65 + 4*65; the index buffers are winding-
 * correct outward (main CCW from +Y, skirts CCW from outside).
 * How to change safely: GRID (quadtree.ts) and the lattice math here MUST
 * change together; the morph snap phase (i+1) must match quadtree.morphCoord. */
import * as THREE from 'three';
import { GRID, morphCoord } from './quadtree';

export interface NodeTemplate {
  geometry: THREE.BufferGeometry;
}

export function buildNodeTemplate(grid: number = GRID): NodeTemplate {
  const n = grid;
  const main = n * n;
  const skirt = 4 * n;
  const total = main + skirt;

  const pos = new Float32Array(total * 3);
  const morph = new Float32Array(total * 2);
  const isSkirt = new Float32Array(total);

  const u = (i: number): number => i / (n - 1);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      pos[k * 3] = u(i);
      pos[k * 3 + 2] = u(j);
      morph[k * 2] = u(morphCoord(i, 1));
      morph[k * 2 + 1] = u(morphCoord(j, 1));
    }
  }
  for (let s = 0; s < 4; s++) {
    for (let e = 0; e < n; e++) {
      const k = main + s * n + e;
      const [i, j] =
        s === 0 ? [0, e] : s === 1 ? [n - 1, e] : s === 2 ? [e, n - 1] : [e, 0];
      pos[k * 3] = u(i);
      pos[k * 3 + 2] = u(j);
      morph[k * 2] = u(morphCoord(i, 1));
      morph[k * 2 + 1] = u(morphCoord(j, 1));
      isSkirt[k] = 1;
    }
  }

  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  // skirt quads, outward winding (derived per side in the header)
  for (let s = 0; s < 4; s++) {
    const base = main + s * n;
    const edge = (e: number): number => (s === 0 ? e * n : s === 1 ? e * n + (n - 1) : s === 2 ? n * (n - 1) + e : e);
    for (let e = 0; e < n - 1; e++) {
      const e0 = edge(e);
      const e1 = edge(e + 1);
      const s0 = base + e;
      const s1 = base + e + 1;
      if (s === 1 || s === 3) idx.push(e0, e1, s0, e1, s1, s0);
      else idx.push(e0, s0, e1, e1, s0, s1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aMorph', new THREE.BufferAttribute(morph, 2));
  geometry.setAttribute('aSkirt', new THREE.BufferAttribute(isSkirt, 1));
  geometry.setIndex(idx);
  // unit square; the shader displaces, so culling uses an explicit generous
  // sphere (set per mesh via mesh.boundingSphere override is not supported:
  // keep frustumCulled on and rely on three recomputing from geometry — we
  // instead disable per-mesh culling and cull in the terrain system).
  geometry.computeBoundingSphere();
  return { geometry };
}
