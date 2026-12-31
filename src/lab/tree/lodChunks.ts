/* lodChunks.ts - OAK3-LOD L2e: leaf instances split into clump chunks, tier chosen per clump.
 * OAK3-LOD L2e: the far tier keeps EVERY leaf as a 4-tri blade out to ~150 m (no blotchy
 * sampling); beyond ~250 m one area-preserving hull per shoot takes over.
 * Inputs: placed leaf items (clump centre + birth + shoot), the lab stage.
 * Outputs: per chunk, meshes for tier 0/1/2 (all leaves) and tier 3 (hulls), plus helpers.
 * Invariants: a leaf appears in exactly ONE visible tier; tier 3 uses the tier-2 rank encoding,
 *  so the shared shader's far-band clip keeps it on at long range.
 * How to change safely: keep the tier ids in step with buildLeafTier in oakLeafInstanced. */
import * as THREE from 'three';
import type { LeafInstance } from '../../render/veg/tree/leaves';
import { buildLeafTier } from '../../render/veg/oakLeafInstanced';
import { withPlacementRepeated } from './placement';
import type { SotmLeafStage } from './sotmLeaves';

export interface LeafChunk {
  centre: [number, number, number];
  items: LeafInstance[];
  meshes: THREE.Mesh[]; // index = tier 0/1/2(leaves)/3(hulls)
  farCount: number;
  tris: number;
  /** USER 11-17 leaf shapes: max reach of a leaf from `centre` (tree-local m, incl. blade). */
  radius: number;
}

/** USER 11-17 leaf shapes: removal level per leaf (L7a), so tier 0/1 chunk leaves thin exactly
 *  like the tier-2 volume blade they share the screen with. Absent = 0 (never thinned near). */
export type LevelOf = (it: LeafInstance) => number;
const levelsFor = (items: readonly LeafInstance[], levelOf?: LevelOf): number[] | undefined =>
  levelOf ? items.map(levelOf) : undefined;

const bornPrefix = (items: readonly LeafInstance[], threshold: number): number => {
  let lo = 0, hi = items.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if ((items[m]!.birth ?? 1) <= threshold) lo = m + 1; else hi = m; }
  return lo;
};

/** One area-preserving hull per shoot (the 5-8 blades of a short shoot, merged). */
export function shootHulls(items: readonly LeafInstance[]): LeafInstance[] {
  const groups = new Map<number, LeafInstance[]>();
  for (const it of items) {
    const g = groups.get(it.shoot);
    if (g) g.push(it); else groups.set(it.shoot, [it]);
  }
  return [...groups.values()].map((g) => {
    const a = g[0]!, p: [number, number, number] = [0, 0, 0];
    for (const it of g) { p[0] += it.p[0]; p[1] += it.p[1]; p[2] += it.p[2]; }
    p[0] /= g.length; p[1] /= g.length; p[2] /= g.length;
    return { ...a, p, size: a.size * Math.sqrt(g.length) * 1.15 };
  });
}

/** Group leaves by clump centre and build tier meshes per clump. */
export function buildChunks(o: SotmLeafStage, items: readonly LeafInstance[], levelOf?: LevelOf): LeafChunk[] {
  const by = new Map<string, LeafInstance[]>();
  for (const it of items) {
    const c = it.clump, key = `${c[0].toFixed(2)}|${c[1].toFixed(2)}|${c[2].toFixed(2)}`;
    const g = by.get(key);
    if (g) g.push(it); else by.set(key, [it]);
  }
  const out: LeafChunk[] = [];
  for (const list of by.values()) {
    const sorted = [...list].sort((a, b) => (a.birth ?? 1) - (b.birth ?? 1));
    const hulls = shootHulls(sorted);
    const meshes = [0, 1, 2].map((t) => {
      const geo = withPlacementRepeated(buildLeafTier(sorted, o.blade, t, o.normalBend, levelsFor(sorted, levelOf)), o.treeGeo, sorted.length);
      const mesh = new THREE.Mesh(geo, o.mat);
      mesh.frustumCulled = false; mesh.receiveShadow = o.q.get('noReceive') !== '1';
      mesh.position.y = -o.sinkY; o.scene.add(mesh);
      return mesh;
    });
    // tier 3 = hulls, built with the tier-2 rank encoding so the far-band shader keeps them on.
    const hg = withPlacementRepeated(buildLeafTier(hulls, o.blade, 2, o.normalBend), o.treeGeo, hulls.length);
    const hullMesh = new THREE.Mesh(hg, o.mat);
    hullMesh.frustumCulled = false; hullMesh.receiveShadow = false;
    hullMesh.position.y = -o.sinkY; o.scene.add(hullMesh);
    meshes.push(hullMesh);
    const c = sorted[0]!.clump;
    let radius = 0;
    for (const it of sorted) radius = Math.max(radius, Math.hypot(it.p[0] - c[0], it.p[1] - c[1], it.p[2] - c[2]) + it.size * 2);
    out.push({ centre: [c[0], c[1] - o.sinkY, c[2]], items: sorted, meshes, farCount: hulls.length,
      tris: (meshes[2]!.geometry.getIndex()?.count ?? 0) / 3, radius });
  }
  return out;
}

export function revealChunks(chunks: readonly LeafChunk[], threshold: number): void {
  for (const ch of chunks) {
    const n = bornPrefix(ch.items, threshold);
    for (let t = 0; t < 4; t++) {
      const cg = ch.meshes[t]!.geometry as THREE.InstancedBufferGeometry;
      cg.instanceCount = t === 3 ? Math.min(ch.farCount, Math.ceil(n / 6)) : n;
    }
  }
}

/** OAK3-LOD L2f: rewrite each chunk's instance buffers to the leaves still alive at this
 *  (birth, density) pair. Called ONCE per slider change, never per frame. */
export function compactChunks(o: SotmLeafStage, chunks: readonly LeafChunk[],
  birthT: number, densityT: number, levelOf?: LevelOf): void {
  for (const ch of chunks) {
    const vis = ch.items.filter((it) => (it.birth ?? 1) <= birthT && (it.densityRank ?? 0) < densityT);
    const hulls = shootHulls(vis);
    for (let t = 0; t < 4; t++) {
      const use = t === 3 ? hulls : vis;
      const geo = withPlacementRepeated(buildLeafTier(use, o.blade, t === 3 ? 2 : t, o.normalBend, t === 3 ? undefined : levelsFor(use, levelOf)), o.treeGeo, use.length);
      const mesh = ch.meshes[t]!; mesh.geometry.dispose(); mesh.geometry = geo;
    }
  }
}

export function chunkTiers(chunks: readonly LeafChunk[], visible: ReadonlyArray<boolean>): void {
  for (const ch of chunks) for (let t = 0; t < 4; t++) ch.meshes[t]!.visible = visible[t] ?? false;
}

/** L3b: a tier change is a 2 s time-based fade played ONCE when a band edge (with 10 %
 *  hysteresis) is crossed. At rest exactly one tier is drawn - never two coexisting at 200 m. */
const tierState = new WeakMap<LeafChunk, { tiers: number[]; from: number[]; atD: number; t: number }>();
export const L3B_FADE_S = 2;

export function chunkByDistance(chunks: readonly LeafChunk[], cam: THREE.Vector3,
  pick: (d: number) => number[], dt: number, maxNear = 2): void {
  const ds = chunks.map((ch) => Math.hypot(cam.x - ch.centre[0], cam.y - ch.centre[1], cam.z - ch.centre[2]));
  const nearIds = ds.map((d, i) => [d, i] as const).sort((a, b) => a[0] - b[0]).slice(0, maxNear).map((p) => p[1]);
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i]!, d = ds[i]!;
    const want = pick(d).filter((t) => t !== 0 || nearIds.includes(i));
    let st = tierState.get(ch);
    if (!st) { st = { tiers: want, from: [], atD: d, t: 1 }; tierState.set(ch, st); }
    const same = want.length === st.tiers.length && want.every((t) => st.tiers.includes(t));
    // L4c: a NEAR-SET change (tier 0 membership) always fades; a distance-band change keeps
    // the 10 % hysteresis so a chunk sitting on an edge does not flicker.
    const nearChanged = want.includes(0) !== st.tiers.includes(0);
    const distFar = Math.abs(d - st.atD) > Math.max(0.5, st.atD * 0.1);
    if (!same && st.t >= 1 && (nearChanged || distFar)) { st.from = st.tiers; st.tiers = want; st.atD = d; st.t = 0; }
    st.t = Math.min(1, st.t + Math.max(0, dt) / L3B_FADE_S);
    // During the fade both tiers draw; at rest only the arrived one.
    const showing = st.t < 1 ? [...new Set([...st.from, ...st.tiers])] : st.tiers;
    for (let t = 0; t < 4; t++) ch.meshes[t]!.visible = showing.includes(t);
  }
}
