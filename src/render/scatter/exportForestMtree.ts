/* exportForestMtree.ts - X8 ADDENDUM 9.2 lab tool: publish our 25 m oak in the SI pack contract
 * (wood mesh + ONE leaf-template mesh LAST + one 3x4 xform per leaf). Off unless ?exportmtree=1.
 * Inputs: SOTM wood geometry, the LeafInstance list that placed the stand crown, blade config.
 * Output: chunked base64 .mtree bytes on window.__FOREST_MTREE (like bakeMain's dump).
 * The pack builder lives in family-neutral rtlab/si to keep the SCALE_ARCHITECTURE guard green. */
import { pageSearch } from '../../core/pageSearch';
import type * as THREE from 'three';
import type { OakLeaf3d } from '../../config/oakLab';
import type { LeafPlacement } from '../../rtlab/si/forestMtreeExport';

export async function publishForestMtree(wood: THREE.BufferGeometry, items: readonly LeafPlacement[],
  blade: OakLeaf3d, barkIndex?: THREE.BufferAttribute): Promise<void> {
  const mode = new URLSearchParams(pageSearch()).get('exportmtree');
  if (mode !== '1' && mode !== 'stamped') return;
  const [{ writeMtree }, { siContractMtree }, { stampedOakMtree }] = await Promise.all([
    import('../../rtlab/si/mtree'), import('../../rtlab/si/forestMtreeExport'), import('./forestMtree')
  ]);
  // X8 rebake: ?exportmtree=stamped uses the SAME stamped crown geometry the stand draws,
  // instead of the leaf-template + one-xform-per-leaf contract whose bake had a flat top.
  const qs = new URLSearchParams(pageSearch());
  const step = Math.max(1, Number(qs.get('leafStep') ?? 1));
  const minY = qs.has('leafMinY') ? Number(qs.get('leafMinY')) : -Infinity;
  const one = mode === 'stamped' && barkIndex
    ? stampedOakMtree(wood, barkIndex, 'forest_oak_25m', step, minY)
    : siContractMtree(wood, items, blade, 'forest_oak_25m');
  // Four identical tree records: all SI slots share the same meshes, as in the lab before.
  const pack = { meshes: one.meshes, trees: [0, 1, 2, 3].map((i) => ({ ...one.trees[0]!, name: `forest_oak_${i}` })) };
  const bytes = writeMtree(pack);
  (window as unknown as Record<string, unknown>).__FOREST_MTREE = (i: number): string => {
    const lo = i * 1048576, hi = Math.min(bytes.length, lo + 1048576);
    let s = '';
    for (let k = lo; k < hi; k += 8192) s += String.fromCharCode(...bytes.subarray(k, Math.min(hi, k + 8192)));
    return btoa(s);
  };
  console.info(`[sotmOak] exported SI-contract .mtree ${(bytes.length / 1e6).toFixed(1)} MB, ` +
    `${one.meshes.length} meshes, ${one.trees[0]!.parts.length} parts (${items.length} leaves)`);
}
