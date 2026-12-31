/* threejs-tree-gen.d.ts - minimal ambient types for the pinned ProcThreeTree
 * package (MIT, github:SamG-Coder/ProcThreeTree#e460832d74cbdedc6fceb0bc0d0bb25e31c115d1).
 * The package ships no types (exports: ./src/index.js only), so this declares just
 * the surface STRAND uses: rules, createTree, createMeshLOD, generateMaps.
 * Script-style ambient file (no imports/exports) so it registers globally.
 * How to change safely: extend only with functions the pt worker actually calls. */
declare module 'threejs-tree-gen' {
  /** The group createTree returns: children[0] wood, children[1] foliage. */
  export type PtGenGroup = import('three').Group & {
    children: import('three').Mesh[];
    recipe: Record<string, unknown>;
    maps: Record<string, Record<string, import('three').DataTexture>>;
    bounds: { min: import('three').Vector3; max: import('three').Vector3 };
    stats?: { triangles: number; leaves: number };
  };
  export interface PtGenMaps {
    albedo: import('three').DataTexture;
    normal: import('three').DataTexture;
    orm: import('three').DataTexture;
  }
  export function rules(input: Record<string, unknown>): Record<string, unknown>;
  export function createTree(input: Record<string, unknown>): PtGenGroup;
  export function createMeshLOD(tree: PtGenGroup, factor: number): PtGenGroup;
  export function planTreeLODs(tree: PtGenGroup, opts: Record<string, unknown>): { levels: { factor: number }[] };
  export function generateMaps(input: Record<string, unknown>, kind: 'bark' | 'leaf'): PtGenMaps;
  /** PT.15 CP1: true for grass/flower/crop/fern presets (cardGeometry unless closeup). */
  export function isCard(name: string): boolean;
}

/** PT.11: TreeGen's grass builder, reached through the vite alias `treegen-grass`
 * (node_modules/threejs-tree-gen/src/grass.js). single=true -> ONE tuft at the origin. */
declare module 'treegen-grass' {
  export function grassGeometry(input?: Record<string, unknown>, single?: boolean): import('three').BufferGeometry;
}
