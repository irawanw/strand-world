/* triCensus.ts - the frame's triangle budget, per object.
 *
 * Purpose: answer "WHO is over the 6 M-triangle cap" - which `renderer.info` cannot.
 * Two reasons: (a) info.render.triangles ACCUMULATES EVERY pass of the frame, and the
 * sea's refraction and reflection are two more full scene renders (App's `?refr`/`?refl`
 * flags exist because of it), so the number is up to ~2.5x the main pass; (b) it is one
 * number, so a frame at 8.3 M says nothing about grass versus trees versus terrain.
 *
 * This walks the scene graph the way three's own projector does - an invisible subtree
 * is skipped, exactly as it is skipped at draw time - and sums what ONE main-pass draw
 * submits: triangles x instances, grouped by the mesh's name, its geometry's name, or
 * its material's name, whichever is set first (the grass tiers name their geometry,
 * e.g. `grass_16m_4096`; the instanced props name their meshes).
 *
 * Inputs: the scene root. Output: `TriCensus`. Pure read; no allocation beyond the map,
 * and callers take it once per `info()` call, never per frame.
 *
 * How to change safely: an InstancedBufferGeometry whose `instanceCount` was never set
 * reads as Infinity in three; such a mesh draws nothing meaningful, so it counts as 0
 * rather than poisoning the total. A mesh with no `position` attribute (a light, a
 * group) contributes nothing.
 */
import type { BufferGeometry, Mesh, Object3D } from 'three';

export interface TriCensus {
  /** Triangles submitted by the MAIN scene draw only. */
  total: number;
  /** Meshes that contributed (visible, with a position attribute). */
  meshes: number;
  /** `[label, triangles]` most expensive first, at most the caller's limit. */
  byName: [string, number][];
  /** The same triangles rolled up by the top-most NAMED ancestor of each mesh - the
   * system that owns it (`grass`, `bush`, `tree`, `scatter`, `water`, `sky`, ...).
   * This is the table the 6 M budget is judged by: a CDLOD terrain node and a rain
   * ring are both nameless meshes, so `byName` alone cannot tell them apart. */
  byGroup: [string, number][];
}

/** Instances one mesh draws: an InstancedMesh keeps its count on the mesh, an
 * InstancedBufferGeometry keeps it on the geometry (the grass tiers do this). */
function instancesOf(mesh: Object3D, geo: BufferGeometry & { instanceCount?: number }): number {
  const im = mesh as unknown as { isInstancedMesh?: boolean; count?: number };
  if (im.isInstancedMesh) return im.count ?? 0;
  const n = geo.instanceCount;
  if (n === undefined) return 1; // a plain BufferGeometry: one instance
  return Number.isFinite(n) ? n : 0; // instanced but never sized: it draws nothing
}

export function triangleCensus(root: Object3D, limit = 60): TriCensus {
  const byName = new Map<string, number>();
  const byGroup = new Map<string, number>();
  let total = 0;
  let meshes = 0;

  /** `group` is the first named ancestor seen on the way down ('' = none yet). */
  const walk = (o: Object3D, group: string): void => {
    if (!o.visible) return; // three does not render an invisible subtree
    const owner = group !== '' ? group : o.name;
    const mesh = o as Mesh;
    if (mesh.isMesh) {
      const geo = mesh.geometry as BufferGeometry & { instanceCount?: number };
      const pos = geo.getAttribute('position');
      if (pos) {
        const trisPerInstance = geo.index ? geo.index.count / 3 : pos.count / 3;
        const inst = instancesOf(mesh, geo);
        const tris = Math.round(trisPerInstance * inst);
        total += tris;
        meshes++;
        const mat = mesh.material as { name?: string; type?: string } | undefined;
        const label =
          mesh.name || geo.name || mat?.name || `${mesh.type}:${mat?.type ?? 'no-material'}`;
        byName.set(label, (byName.get(label) ?? 0) + tris);
        byGroup.set(owner || '(unnamed)', (byGroup.get(owner || '(unnamed)') ?? 0) + tris);
      }
    }
    for (const c of o.children) walk(c, owner);
  };
  walk(root, '');

  return {
    total,
    meshes,
    byName: [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit),
    byGroup: [...byGroup.entries()].sort((a, b) => b[1] - a[1])
  };
}
