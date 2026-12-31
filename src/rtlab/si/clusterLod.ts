/* clusterLod.ts - offline Nanite-style cluster LOD chain for the hero tree's connected wood.
 * Purpose: inventory the big tree's meshes and build a chain of ~128-triangle cluster levels
 *   (100/50/25/12%) with border-locked simplification so neighbouring groups never crack.
 * Inputs: a parsed MtreePack + tree index. Outputs: InventoryRow[] and per-mesh ClusterLevel[],
 *   each cluster carrying its level, bounding sphere and absolute simplification error (metres).
 * Invariants: deterministic (cluster order is Morton-sorted, no RNG); leaf meshes are NOT touched
 *   (their continuous LOD lives in siMain.ts); errors are scaled by meshopt's mesh extent.
 * How to change safely: this is OFFLINE only - N1b consumes these clusters in the renderer;
 *   bump the chain version if GROUP / MAX_TRIS / level fractions change.
 */
import type { MtreePack } from './mtree';

export interface InventoryRow {
  mesh: number;
  name: string;
  role: 'trunk+branch' | 'leaf';
  triCount: number;
  instances: number;
  drawnTris: number;
}

export interface ClusterRecord {
  level: number;
  indices: Uint32Array;
  center: [number, number, number];
  radius: number;
  errorM: number;
}

export interface ClusterLevel {
  level: number;
  fraction: number;
  clusters: number;
  tris: number;
  maxErrorCm: number;
}

export interface MeshClusterLod {
  mesh: number;
  levels: ClusterLevel[];
  clusters: ClusterRecord[];
}

export interface ClusterLodResult {
  inventory: InventoryRow[];
  lods: MeshClusterLod[];
  buildMs: number;
}

export const CLUSTER_CFG = {
  maxTriangles: 128,
  maxVertices: 128,
  groupClusters: 6, // ~4-8 neighbouring clusters per locked-border simplify group
  fractions: [1, 0.5, 0.25, 0.12],
};

/** One instance per tree part (accel.ts creates one instance row per part). */
export function inventory(pack: MtreePack, treeIndex: number): InventoryRow[] {
  const tree = pack.trees[treeIndex]!;
  const counts = new Array(pack.meshes.length).fill(0) as number[];
  for (const p of tree.parts) counts[p.mesh]!++;
  return pack.meshes.map((m, i): InventoryRow => {
    const leaf = m.materials.length > 0 && m.materials[0] === 1;
    return { mesh: i, name: m.name, role: leaf ? 'leaf' : 'trunk+branch', triCount: m.indices.length / 3,
      instances: counts[i]!, drawnTris: counts[i]! * (m.indices.length / 3) };
  }).filter((r) => r.instances > 0);
}

/** Quantize a centre into 10 bits per axis and sort clusters by 3D Morton code. */
function mortonOrder(cs: ClusterRecord[], lo: number[], extent: number): ClusterRecord[] {
  const q = (v: number, axis: number): number => Math.max(0, Math.min(1023, Math.floor((v - lo[axis]!) / Math.max(1e-6, extent) * 1023)));
  const spread = (v: number): number => { let r = 0; for (let b = 0; b < 10; b++) r |= ((v >> b) & 1) << (3 * b); return r; };
  return cs.slice().sort((a, b) => {
    const code = (c: ClusterRecord): number => spread(q(c.center[0], 0)) | (spread(q(c.center[1], 1)) << 1) | (spread(q(c.center[2], 2)) << 2);
    return code(a) - code(b);
  });
}

function meshletsToClusters(buffers: import('meshoptimizer/clusterizer').MeshletBuffers,
  clusterizer: typeof import('meshoptimizer/clusterizer').MeshoptClusterizer,
  pos: Float32Array, level: number, errorM: number): ClusterRecord[] {
  const out: ClusterRecord[] = [];
  for (let i = 0; i < buffers.meshletCount; i++) {
    const m = clusterizer.extractMeshlet(buffers, i);
    const idx = new Uint32Array(m.triangles.length);
    for (let j = 0; j < m.triangles.length; j++) idx[j] = m.vertices[m.triangles[j]!]!;
    const b = clusterizer.computeClusterBounds(idx, pos, 3);
    out.push({ level, indices: idx, center: [b.centerX, b.centerY, b.centerZ], radius: b.radius, errorM });
  }
  return out;
}

/** Build the 100/50/25/12% chain for one connected (non-leaf) mesh.
 *  Every level simplifies the SAME original group with borders locked, so group borders are
 *  identical at every LOD (no cross-level cracks) and the target fraction is exact. */
export async function buildChain(indices: Uint32Array, pos: Float32Array, cfg = CLUSTER_CFG): Promise<{ levels: ClusterLevel[]; clusters: ClusterRecord[] }> {
  const clusterizer = (await import('meshoptimizer/clusterizer')).MeshoptClusterizer;
  const simplifier = (await import('meshoptimizer/simplifier')).MeshoptSimplifier;
  await clusterizer.ready; await simplifier.ready;
  const scale = simplifier.getScale(pos, 3);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k]!, pos[i + k]!); hi[k] = Math.max(hi[k]!, pos[i + k]!);
  }
  const extent = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
  const base = meshletsToClusters(clusterizer.buildMeshlets(indices, pos, 3, cfg.maxVertices, cfg.maxTriangles, 0),
    clusterizer, pos, 0, 0);
  const groups: Uint32Array[] = [];
  const sorted = mortonOrder(base, lo, extent);
  for (let s = 0; s < sorted.length; s += cfg.groupClusters) {
    const group = sorted.slice(s, s + cfg.groupClusters);
    let n = 0; for (const c of group) n += c.indices.length;
    const merged = new Uint32Array(n);
    let o = 0; for (const c of group) { merged.set(c.indices, o); o += c.indices.length; }
    groups.push(merged);
  }
  const all: ClusterRecord[] = base.slice();
  const levels: ClusterLevel[] = [{ level: 0, fraction: 1, clusters: base.length,
    tris: base.reduce((n, c) => n + c.indices.length / 3, 0), maxErrorCm: 0 }];
  for (let li = 1; li < cfg.fractions.length; li++) {
    const next: ClusterRecord[] = [];
    for (const merged of groups) {
      const target = Math.max(3, Math.floor((merged.length / 3) * cfg.fractions[li]!)) * 3;
      const [simplified, err] = simplifier.simplify(merged, pos, 3, target, 1e9, ['LockBorder']);
      const errorM = err * scale;
      next.push(...meshletsToClusters(clusterizer.buildMeshlets(simplified, pos, 3, cfg.maxVertices, cfg.maxTriangles, 0),
        clusterizer, pos, li, errorM));
    }
    all.push(...next);
    levels.push({ level: li, fraction: cfg.fractions[li]!, clusters: next.length,
      tris: next.reduce((n, c) => n + c.indices.length / 3, 0),
      maxErrorCm: next.reduce((m, c) => Math.max(m, c.errorM * 100), 0) });
  }
  return { levels, clusters: all };
}

/** Full offline report: inventory + one cluster chain per non-leaf mesh of the hero tree. */
export async function buildClusterLods(pack: MtreePack, treeIndex: number): Promise<ClusterLodResult> {
  const t0 = performance.now();
  const inv = inventory(pack, treeIndex);
  const lods: MeshClusterLod[] = [];
  for (const row of inv) {
    if (row.role === 'leaf') continue;
    const m = pack.meshes[row.mesh]!;
    const { levels, clusters } = await buildChain(m.indices, m.positions);
    lods.push({ mesh: row.mesh, levels, clusters });
  }
  return { inventory: inv, lods, buildMs: performance.now() - t0 };
}

export function formatReport(r: ClusterLodResult): string {
  const out: string[] = [];
  out.push('INVENTORY mesh role tris instances drawnTris');
  for (const i of r.inventory) out.push(`${i.mesh} ${i.name} ${i.role} ${i.triCount} ${i.instances} ${i.drawnTris}`);
  for (const l of r.lods) {
    out.push(`MESH ${l.mesh} CLUSTER CHAIN`);
    out.push('level fraction clusters tris maxErrorCm');
    for (const s of l.levels) out.push(`${s.level} ${s.fraction} ${s.clusters} ${s.tris} ${s.maxErrorCm.toFixed(2)}`);
  }
  out.push(`BUILD_MS ${r.buildMs.toFixed(1)}`);
  return out.join('\n');
}
