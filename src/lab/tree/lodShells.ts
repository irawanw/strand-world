/* lodShells.ts - OAK3-LOD L3g: the far crown shell drawn through the leaf material.
 * ONE identity instance (iPos=0, iQuat=identity, size 1) so leafInstance.glsl places its
 * vertices unchanged; the shell's own material defines LOD_SHELL (its own uShellW fade, never
 * band-clipped as a macro leaf). Lighting, STUDIO gain, season and fog match the leaves exactly.
 * Geometry: a lumpy directional envelope over each clump's own leaf positions, clipped below the
 * crown base. castShadow on, receiveShadow off. */
import * as THREE from 'three';
import type { LeafInstance } from '../../render/veg/tree/leaves';

export interface LodShellRow { readonly detail: number; readonly envelopeFrac: number }
export const OAK_LOD_SHELL: LodShellRow = { detail: 1, envelopeFrac: 0.95 };

export interface LodShellStage {
  readonly tris: number; readonly clumps: number;
  readonly minY: { shell: number; leaf: number; scale: number };
  readonly centre: THREE.Vector3;
  isVisible(): { visible: boolean; instances: number };
  setVisible(on: boolean, scale?: number): void;
  setSeason(): void;
  object(): THREE.Mesh;
  dispose(): void;
}

interface Clump { c: [number, number, number]; leaves: Array<[number, number, number]> }

function clumpsOf(items: readonly LeafInstance[]): { cs: Clump[]; base: number } {
  const by = new Map<string, Clump>();
  let base = Infinity;
  for (const it of items) base = Math.min(base, it.p[1]);
  for (const it of items) {
    if (it.p[1] < base + 0.05) continue; // clip below the crown base
    const c = it.clump, key = `${c[0].toFixed(2)}|${c[1].toFixed(2)}|${c[2].toFixed(2)}`;
    let g = by.get(key);
    if (!g) { g = { c: [c[0], c[1], c[2]], leaves: [] }; by.set(key, g); }
    g.leaves.push(it.p);
  }
  return { cs: [...by.values()].filter((g) => g.leaves.length > 3), base };
}

/** Lumpy per-clump envelope pushed out to the leaves' reach in each icosphere direction. */
function envelope(cs: readonly Clump[], row: LodShellRow, minY: number): THREE.BufferGeometry {
  const tmpl = new THREE.IcosahedronGeometry(1, row.detail), tp = tmpl.getAttribute('position');
  const pos: number[] = [];
  for (const cl of cs) {
    const off = cl.leaves.map((p): [number, number, number] => [p[0] - cl.c[0], p[1] - cl.c[1], p[2] - cl.c[2]]);
    for (let i = 0; i < tp.count; i += 3) {
      const v: number[] = [];
      for (let k = 0; k < 3; k++) {
        const x = tp.getX(i + k), y = tp.getY(i + k), z = tp.getZ(i + k), len = Math.hypot(x, y, z) || 1;
        let reach = 0;
        for (const o of off) reach = Math.max(reach, (o[0] * x + o[1] * y + o[2] * z) / len);
        const r = Math.max(0.15, reach * row.envelopeFrac);
        // L4c: clamp lobes at the crown base so no low brown lump hangs below the leaves.
        v.push(cl.c[0] + x / len * r, Math.max(minY, cl.c[1] + y / len * r), cl.c[2] + z / len * r);
      }
      pos.push(...v);
    }
  }
  tmpl.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

export function createLodShells(scene: THREE.Scene, items: readonly LeafInstance[],
  mat: THREE.Material, treeGeo: THREE.BufferGeometry, sinkY: number, sizeScale = 1): LodShellStage {
  const row = OAK_LOD_SHELL, { cs, base } = clumpsOf(items);
  // L4c: clamp to the LOWEST LEAF, not the clump-centre base. After the x0.48 pre-scale the
  // lowest shell vertex must be >= the lowest displayed leaf (the LOD2 mask bottom).
  // Only leaves the density/birth cull KEEPS contribute to the visible LOD2 mask bottom.
  let minLeafY = Infinity;
  for (const it of items) if ((it.densityRank ?? 0) < 0.44 && (it.birth ?? 1) <= 0.86) minLeafY = Math.min(minLeafY, it.p[1]);
  if (!Number.isFinite(minLeafY)) for (const it of items) minLeafY = Math.min(minLeafY, it.p[1]);
  const src = envelope(cs, row, minLeafY + 0.4);
  console.log('SHELL_MINY base', base.toFixed(2), 'minLeafY', minLeafY.toFixed(2), 'sizeScale', sizeScale.toFixed(3));
  // L3g: the leaf template's blade is divided by uTreeScale in leafInstance.glsl then
  // re-scaled in vegPlace; envelope vertices are absolute metres, so pre-scale them by the
  // same live size factor the chunks get, or the shell renders at grown size (2x too big).
  if (sizeScale !== 1) {
    const p = src.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { p.setX(i, p.getX(i) * sizeScale); p.setY(i, p.getY(i) * sizeScale); p.setZ(i, p.getZ(i) * sizeScale); }
    p.needsUpdate = true;
  }
  const n = src.getAttribute('position').count;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', src.getAttribute('position'));
  g.setAttribute('normal', src.getAttribute('normal'));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2).fill(0.5), 2));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute('aRank', new THREE.Float32BufferAttribute(new Float32Array(n).fill(-5), 1));
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 0]), 3));
  g.setAttribute('iQuat', new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 0, 1]), 4));
  g.setAttribute('iData', new THREE.InstancedBufferAttribute(new Float32Array([1, 1.2, 0, 0]), 4));
  g.setAttribute('iClump', new THREE.InstancedBufferAttribute(new Float32Array([0, 6, 0, 0]), 4)); // w=0: keep the envelope normal
  g.setAttribute('iRank', new THREE.InstancedBufferAttribute(new Float32Array([0, 0]), 2)); // L7a fix B: one vec2, not two floats
  g.setAttribute('iLevel', new THREE.InstancedBufferAttribute(new Float32Array([0]), 1)); // L7a: a shell is never removed
  for (const name of ['aXZ', 'aCuts', 'aRotTilt', 'aParams']) {
    if (g.getAttribute(name)) continue;
    const s = (treeGeo.getAttribute(name) as THREE.InterleavedBufferAttribute | THREE.BufferAttribute | undefined);
    if (!s) continue;
    const a = new Float32Array(s.itemSize);
    for (let c = 0; c < s.itemSize; c++) a[c] = s.getComponent(0, c) ?? 0;
    g.setAttribute(name, new THREE.InstancedBufferAttribute(a, s.itemSize));
  }
  g.instanceCount = 1; // InstancedBufferGeometry defaults to Infinity - no draw without this
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = false; mesh.position.y = -sinkY;
  scene.add(mesh);
  return {
    tris: n / 3, clumps: cs.length,
    centre: cs.reduce((v, c) => v.add(new THREE.Vector3(c.c[0], c.c[1], c.c[2])), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, cs.length)),
    minY: { shell: Number.isFinite(minLeafY) ? (minLeafY + 0.4) * sizeScale : 0, leaf: Number.isFinite(minLeafY) ? minLeafY * sizeScale : 0, scale: sizeScale },
    isVisible: () => ({ visible: mesh.visible, instances: g.instanceCount, layers: mesh.layers.mask, attr: g.getAttribute('iPos').count }),
    object: () => mesh, setVisible(on, scale) { mesh.visible = on; if (scale !== undefined) mesh.castShadow = scale > 0.999; },
    setSeason() { /* shared uPheno */ },
    dispose() { scene.remove(mesh); g.dispose(); }
  };
}
