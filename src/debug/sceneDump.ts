/* sceneDump.ts - TEMP P2f (planner 21:21): the live scene's drawable inventory, so
 * a tree3d=0 vs tree3d=1 diff names the object that only EXISTS (or only grows)
 * in arm B. Plain JSON only, read-only, no allocation beyond the rows. Deleted
 * with the P2f diagnosis. */
import type * as THREE from 'three';

type Drawable = THREE.Object3D & {
  isMesh?: boolean; isPoints?: boolean; isLine?: boolean;
  instanceCount?: number; drawRange?: { start: number; count: number };
  geometry?: { index?: { count: number } | null; attributes?: { position?: { count: number } };
    instanceCount?: number; drawRange?: { start: number; count: number } };
  material?: { type?: string; name?: string } | { type?: string; name?: string }[];
  renderOrder: number;
};

/** One row per visible-or-not Mesh / Points / Line: who it is, what draws it, how
 * much of it is submitted, and where it sits in the world. */
export function sceneInventory(scene: THREE.Scene): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  scene.traverse((o) => {
    const d = o as Drawable;
    if (!d.isMesh && !d.isPoints && !d.isLine) return;
    const mat = Array.isArray(d.material) ? d.material[0] : d.material;
    const geo = d.geometry;
    const e = o.matrixWorld.elements;
    rows.push({
      n: o.name || '(anon)', p: o.parent?.name ?? '(none)', t: o.type,
      m: `${mat?.type ?? '-'}:${mat?.name ?? '-'}`,
      ic: d.instanceCount ?? geo?.instanceCount ?? -1,
      dr: geo?.drawRange ? `${geo.drawRange.start}+${geo.drawRange.count}` : '',
      idx: geo?.index?.count ?? -1,
      vtx: geo?.attributes?.position?.count ?? -1,
      l: o.layers.mask, o: d.renderOrder, vis: o.visible,
      x: Math.round(e[12] ?? 0), y: Math.round(e[13] ?? 0), z: Math.round(e[14] ?? 0)
    });
  });
  return rows;
}
