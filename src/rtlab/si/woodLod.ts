/* woodLod.ts - per-group Nanite-style wood LOD for the hero tree (N1b).
 * Purpose: partition the hero's connected wood mesh into fixed Morton groups with LOCKED borders
 *   and build 3 levels per group (L0 100%, L1 50%, L2 25%). Append every level's ordered v0/v1/v2
 *   triangles to one pool so the raster vis buffer's primitive id indexes the exact simplified
 *   triangle in the trace re-intersect. Shadows/BVH keep the original L0 pool (untouched).
 * Inputs: mesh indices + positions (object space, stride 3) + CLUSTER_CFG.
 * Outputs: WoodLodData = appended ordered-tri pool, per-vertex (group<<2|level) meta, and per-group
 *   level ranges + bounding sphere + absolute errors (metres).
 * Invariants: deterministic (Morton sort, no RNG); each group's L1/L2 simplify the SAME L0 indices
 *   with LockBorder so group borders never crack across levels; meta 0xffffffff = non-LOD geometry.
 * How to change safely: rebuild at startup; nothing is persistent. Bump WOOD_LOD_VERSION on change.
 */
import { CLUSTER_CFG } from './clusterLod';

export const WOOD_LOD_VERSION = 1;

export interface GroupLevel {
  vertexOffset: number; // first vertex in the appended pool (3 verts / triangle)
  vertexCount: number;
  triCount: number;
  errorM: number;
}
export interface LodGroup {
  center: [number, number, number]; // object-space bounding sphere of the group's L0 triangles
  radius: number;
  levels: GroupLevel[]; // index 0/1/2
}
export interface WoodLodData {
  tris: Float32Array; // appended ordered-triangle pool: v0,v1,v2 vec4 per triangle (12 floats)
  meta: Uint32Array; // per vertex: (group << 2) | level
  groups: LodGroup[];
  buildMs: number;
  totalTris: number;
}

/** Quantize centre to 10 bits/axis and return a 3D Morton code (for stable group ordering). */
function morton(c: number[], lo: number[], extent: number): number {
  const spread = (v: number): number => { let r = 0; for (let b = 0; b < 10; b++) r |= ((v >> b) & 1) << (3 * b); return r; };
  const q = (v: number, a: number): number => Math.max(0, Math.min(1023, Math.floor((v - lo[a]!) / Math.max(1e-6, extent) * 1023)));
  return spread(q(c[0]!, 0)) | (spread(q(c[1]!, 1)) << 1) | (spread(q(c[2]!, 2)) << 2);
}

/** Build the appended LOD pool + per-group metadata. No GPU / no three.js. */
export async function buildWoodLod(indices: Uint32Array, positions: Float32Array,
  cfg = CLUSTER_CFG, fractions = [1, 0.5, 0.25]): Promise<WoodLodData> {
  const t0 = performance.now();
  const clusterizer = (await import('meshoptimizer/clusterizer')).MeshoptClusterizer;
  const simplifier = (await import('meshoptimizer/simplifier')).MeshoptSimplifier;
  await clusterizer.ready; await simplifier.ready;
  const scale = simplifier.getScale(positions, 3);

  // The WGSL shading reads otris[v0].w as the ORIGINAL triangle id (u32 bits) to fetch smooth
  // normals from nrms. Map every appended triangle to a valid source triangle: exact for L0
  // (sorted vertex triple) and, for simplified triangles, a triangle incident to one vertex.
  const triByKey = new Map<number, number>();
  const vertToTri = new Int32Array(positions.length / 3).fill(-1);
  const key = (a: number, b: number, c: number): number => {
    const x = Math.min(a, b, c), z = Math.max(a, b, c), y = a + b + c - x - z;
    return x * 1000003 + y * 1009 + z;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
    triByKey.set(key(a, b, c), t / 3);
    if (vertToTri[a]! < 0) vertToTri[a] = t / 3;
    if (vertToTri[b]! < 0) vertToTri[b] = t / 3;
    if (vertToTri[c]! < 0) vertToTri[c] = t / 3;
  }
  const srcTri = (a: number, b: number, c: number): number =>
    triByKey.get(key(a, b, c)) ?? Math.max(0, vertToTri[a]!, vertToTri[b]!, vertToTri[c]!);

  // L0 clusters: meshopt buildMeshlets -> (group<<2|0) meta, centroids for Morton sort.
  const mb = clusterizer.buildMeshlets(indices, positions, 3, cfg.maxVertices, cfg.maxTriangles, 0);
  interface Cl { idx: Uint32Array; c: [number, number, number]; }
  const clusters: Cl[] = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mb.meshletCount; i++) {
    const m = clusterizer.extractMeshlet(mb, i);
    const idx = new Uint32Array(m.triangles.length);
    for (let j = 0; j < m.triangles.length; j++) idx[j] = m.vertices[m.triangles[j]!]!;
    const b = clusterizer.computeClusterBounds(idx, positions, 3);
    const c: [number, number, number] = [b.centerX, b.centerY, b.centerZ];
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, c[k]); hi[k] = Math.max(hi[k]!, c[k]); }
    clusters.push({ idx, c });
  }
  const extent = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
  clusters.sort((a, b) => morton(a.c, lo, extent) - morton(b.c, lo, extent));

  // Fixed groups of neighbouring clusters. Each group's L0 indices are the union of its clusters.
  const groupIndices: Uint32Array[] = [];
  for (let s = 0; s < clusters.length; s += cfg.groupClusters) {
    const g = clusters.slice(s, s + cfg.groupClusters);
    let n = 0; for (const c of g) n += c.idx.length;
    const merged = new Uint32Array(n); let o = 0;
    for (const c of g) { merged.set(c.idx, o); o += c.idx.length; }
    groupIndices.push(merged);
  }

  // 3 levels per group. L1/L2 simplify the SAME L0 indices with LockBorder (borders stay exact).
  const groupLevels: Uint32Array[][] = groupIndices.map(() => []);
  const errors: number[][] = groupIndices.map(() => []);
  for (let gi = 0; gi < groupIndices.length; gi++) {
    const g0 = groupIndices[gi]!;
    groupLevels[gi]![0] = g0; errors[gi]![0] = 0;
    for (let li = 1; li < fractions.length; li++) {
      const target = Math.max(3, Math.floor((g0.length / 3) * fractions[li]!)) * 3;
      const [simplified, err] = simplifier.simplify(g0, positions, 3, target, 1e9, ['LockBorder']);
      groupLevels[gi]![li] = simplified;
      errors[gi]![li] = err * scale;
    }
  }

  // Append ordered triangles for every group x level; fill per-vertex meta.
  let total = 0; for (const gl of groupLevels) for (const l of gl!) total += l.length;
  const tris = new Float32Array(total * 4);
  const trisU32 = new Uint32Array(tris.buffer);
  const meta = new Uint32Array(total);
  const groups: LodGroup[] = [];
  let o = 0;
  for (let gi = 0; gi < groupLevels.length; gi++) {
    const gl = groupLevels[gi]!;
    // group object-space sphere from its L0 triangle vertices.
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    const i0 = gl[0]!;
    for (let t = 0; t < i0.length; t += 3) for (let k = 0; k < 3; k++) {
      const vi = i0[t + k]! * 3;
      const x = positions[vi]!, y = positions[vi + 1]!, z = positions[vi + 2]!;
      mnx = Math.min(mnx, x); mny = Math.min(mny, y); mnz = Math.min(mnz, z);
      mxx = Math.max(mxx, x); mxy = Math.max(mxy, y); mxz = Math.max(mxz, z);
    }
    const center: [number, number, number] = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
    const radius = Math.hypot(mxx - center[0], mxy - center[1], mxz - center[2]);
    const levels: GroupLevel[] = [];
    for (let li = 0; li < gl.length; li++) {
      const ids = gl[li]!;
      const vo = o;
      for (let t = 0; t < ids.length; t += 3) {
        const sid = srcTri(ids[t]!, ids[t + 1]!, ids[t + 2]!);
        const mv = ((gi << 2) | li) >>> 0;
        for (let k = 0; k < 3; k++) {
          const vi = ids[t + k]! * 3, d = (o + k) * 4;
          tris[d] = positions[vi]!; tris[d + 1] = positions[vi + 1]!; tris[d + 2] = positions[vi + 2]!;
          trisU32[d + 3] = sid; // u32 bits of the source triangle id (for nrms lookup in WGSL)
          // v1.w/v2.w are unused by the re-intersect; stash the LOD meta there for ?nanite view.
          if (k > 0) trisU32[d + 3] = mv;
          meta[o + k] = mv;
        }
        o += 3;
      }
      levels.push({ vertexOffset: vo, vertexCount: o - vo, triCount: ids.length / 3, errorM: errors[gi]![li]! });
    }
    groups.push({ center, radius, levels });
  }
  return { tris, meta, groups, buildMs: performance.now() - t0, totalTris: total / 3 };
}
