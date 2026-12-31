/* treeRank.ts - the P2a stochastic-leaf-index pass over one merged tree mesh
 * (docs/arch/P2_TREE3D_BRIEF.md, Cook et al. 2007). Pure: takes the geometry
 * `mergeParts` produced and returns the reordered index plus the two new
 * attributes; no three.js scene, no renderer - unit-testable in Node.
 *
 * What it does:
 * - splits the triangles into bark (aPart 0), leaf cards (aPart 1) and the
 *   ground mark (aPart 2);
 * - groups leaf triangles into QUADS (two tris sharing three vertices) and the
 *   quads into LEAVES: an ez-tree "Double" billboard is two crossed quads that
 *   share their centre, so a leaf is the set of quads with one centre. The rank
 *   is per LEAF, never per quad - a crossed pair must live and die together;
 * - gives every leaf a rank from `rand(seed, 'treeRank', variant, leafIndex)`
 *   (core/rng.ts: same seed, same tree, same screenshot everywhere);
 * - rewrites the index buffer as [bark][ground mark][leaves in rank order,
 *   each leaf's quads and each quad's tris adjacent], so a drawRange prefix is
 *   exactly "the first K leaves" - the superset property the whole rule needs;
 * - writes `aRank` (the leaf's rank, 0 on bark/mark) and `aLeafC` (the leaf's
 *   centre in object space, 0 on bark/mark - the vertex shader shrinks a dying
 *   leaf toward it).
 * Outputs: `TreeRanked` - the new index, the two Float32Arrays, and the counts
 * the buckets' drawRanges and the far-bark copy are cut from.
 * Invariants:
 * - the leaf order is a PREFIX order: bucket k draws leaves [0, K) of the same
 *   sequence every deeper bucket draws, so a tree never changes shape between
 *   buckets, only thins (the brief's "no leaf ever jumps").
 * - bark triangles keep their relative order (the impostor bake draws this
 *   geometry too; winding and material order must not drift).
 * - a leaf triangle whose partner is missing (degenerate source) becomes a
 *   one-triangle "quad": it still ranks, it never blocks the pass.
 * How to change safely: the grouping tests in treeRank.test.ts build synthetic
 * crossed quads and pin the leaf count, the prefix layout and aLeafC; run them
 * plus the golden before touching the matching rules. */
import * as THREE from 'three';
import { hashString, rand } from '../../core/rng';

export interface TreeRanked {
  /** The reordered index (bark, mark, then leaves by rank). */
  index: Uint32Array;
  aRank: Float32Array;
  aLeafC: Float32Array;
  /** Index units (triangles x 3) of the bark+mark block: the shader's rank
   * attributes are 0 below this and the drawRanges start above it. */
  barkIndexCount: number;
  /** Index units of the ground-mark tris, which sit at the END of the bark
   * block (the far-bark copy keeps the mark but not the bark it simplifies). */
  markIndexCount: number;
  /** Index units of ALL leaf triangles. */
  leafIndexCount: number;
  leafCount: number;
  leafQuadCount: number;
  /** Cumulative leaf prefix: `leafPrefix[K]` = index units of the first K
   * leaves (K in [0, leafCount]) - a drawRange never cuts a leaf in half. */
  leafPrefix: Uint32Array;
}

/** One leaf during grouping: its centre and the triangles that draw it. */
interface LeafAcc {
  cx: number;
  cy: number;
  cz: number;
  /** triangle vertex-index triples, quads adjacent in discovery order */
  tris: number[][];
}

/** Group the leaf triangles into quads (tris sharing 3 vertices) and the quads
 * into leaves (quads sharing a centre within `epsM`). Returns leaves with their
 * triangles already quad-adjacent. */
function quadCentre(position: Float32Array, verts: number[]): [number, number, number] {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const v of verts) {
    cx += position[v * 3]!;
    cy += position[v * 3 + 1]!;
    cz += position[v * 3 + 2]!;
  }
  const n = Math.max(verts.length, 1);
  return [cx / n, cy / n, cz / n];
}

/** Group the leaf triangles into quads (tris sharing 3 vertices) and the quads
 * into leaves (quads sharing a centre within `epsM`). Returns leaves with their
 * triangles already quad-adjacent. */
export function groupLeaves(
  position: Float32Array,
  leafTris: number[][],
  epsM = 1e-3
): LeafAcc[] {
  // For every edge (2-vertex subset) of every tri, list the tris holding it.
  const edgeOwner = new Map<string, number[]>();
  const subsets = (t: number[]): string[] => {
    const s = [...t].sort((a, b) => a - b);
    return [`${s[0]},${s[1]}`, `${s[0]},${s[2]}`, `${s[1]},${s[2]}`];
  };
  leafTris.forEach((t, i) => {
    for (const k of subsets(t)) {
      const list = edgeOwner.get(k);
      if (list) list.push(i);
      else edgeOwner.set(k, [i]);
    }
  });
  // pair tris that share an edge and whose union is exactly 4 vertices = one quad
  const quads: { tris: number[]; verts: number[] }[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < leafTris.length; i++) {
    if (seen.has(i)) continue;
    const ti = leafTris[i]!;
    let partner = -1;
    for (const k of subsets(ti)) {
      for (const j of edgeOwner.get(k) ?? []) {
        if (j === i || seen.has(j)) continue;
        const tj = leafTris[j]!;
        const shared = ti.filter((v) => tj.includes(v)).length;
        if (shared === 2 && new Set([...ti, ...tj]).size === 4) {
          partner = j;
          break;
        }
      }
      if (partner >= 0) break;
    }
    const tris = partner >= 0 ? [i, partner] : [i];
    if (partner >= 0) seen.add(partner);
    seen.add(i);
    quads.push({ tris, verts: [...new Set(tris.flatMap((j) => leafTris[j]!))] });
  }
  // group quads into leaves by centre proximity (the crossed pair shares one)
  const leaves: LeafAcc[] = [];
  for (const q of quads) {
    const [cx, cy, cz] = quadCentre(position, q.verts);
    let leaf: LeafAcc | undefined;
    for (const l of leaves) {
      if (Math.abs(l.cx - cx) <= epsM && Math.abs(l.cy - cy) <= epsM && Math.abs(l.cz - cz) <= epsM) {
        leaf = l;
        break;
      }
    }
    if (!leaf) {
      leaf = { cx, cy, cz, tris: [] };
      leaves.push(leaf);
    }
    leaf.tris.push(...q.tris.map((j) => leafTris[j]!));
  }
  return leaves;
}

/** Run the whole pass over one merged variant geometry. */
export function rankTreeMesh(
  geo: THREE.BufferGeometry,
  seed: number,
  variantIndex: number
): TreeRanked {
  const idx = geo.getIndex()!;
  const position = (geo.getAttribute('position') as THREE.BufferAttribute)
    .array as Float32Array;
  const aPart = (geo.getAttribute('aPart') as THREE.BufferAttribute).array as Float32Array;
  const tris = idx.count / 3;
  const barkTris: number[][] = [];
  const markTris: number[][] = [];
  const leafTris: number[][] = [];
  for (let t = 0; t < tris; t++) {
    const v = [idx.getX(t * 3)!, idx.getX(t * 3 + 1)!, idx.getX(t * 3 + 2)!];
    const part = Math.max(aPart[v[0]!]!, aPart[v[1]!]!, aPart[v[2]!]!);
    if (part > 1.5) markTris.push(v);
    else if (part > 0.5) leafTris.push(v);
    else barkTris.push(v);
  }
  const leaves = groupLeaves(position, leafTris);
  const leafCount = leaves.length;
  // one rank per leaf, deterministic in (seed, variant, leafIndex)
  const purpose = hashString('treeRank');
  const order = leaves.map((_, i) => ({ i, r: rand(seed, purpose, variantIndex, i) }));
  order.sort((a, b) => a.r - b.r);
  const denom = Math.max(leafCount, 1);
  const vertCount = position.length / 3;
  const aRank = new Float32Array(vertCount);
  const aLeafC = new Float32Array(vertCount * 3);
  const leafPrefix = new Uint32Array(leafCount + 1);
  const out = new Uint32Array(idx.count);
  const emitTris = (list: number[][], w0: number): number => {
    let w = w0;
    for (const t of list) {
      out[w++] = t[0]!;
      out[w++] = t[1]!;
      out[w++] = t[2]!;
    }
    return w;
  };
  let w = emitTris(barkTris, 0);
  w = emitTris(markTris, w);
  const barkIndexCount = w;
  leafPrefix[0] = barkIndexCount; // prefix 0 = "leaves stop right after bark+mark"
  for (let k = 0; k < leafCount; k++) {
    const leaf = leaves[order[k]!.i]!;
    const rank = k / denom;
    for (const v of leaf.tris.flat()) {
      aRank[v] = rank;
      aLeafC[v * 3] = leaf.cx;
      aLeafC[v * 3 + 1] = leaf.cy;
      aLeafC[v * 3 + 2] = leaf.cz;
    }
    w = emitTris(leaf.tris, w);
    leafPrefix[k + 1] = w;
  }
  return {
    index: out,
    aRank,
    aLeafC,
    barkIndexCount,
    markIndexCount: markTris.length * 3,
    leafIndexCount: w - barkIndexCount,
    leafCount,
    leafQuadCount: leafTris.length / 2,
    leafPrefix
  };
}

/** The leaves a prefix of `frac` of the crown draws (whole leaves only). */
export function leafPrefixFor(ranked: TreeRanked, frac: number): number {
  const k = Math.min(ranked.leafCount, Math.max(0, Math.round(frac * ranked.leafCount)));
  return ranked.leafPrefix[k]!;
}

/** Index units of the FAR geometry's prefix for a leaf fraction (P2c step 2):
 * the far index is [simplified bark][mark][leaves by rank up to the BUILD frac],
 * so a bucket's range for leaf frac `f` is the simplified bark + the mark + the
 * leaf run the near geometry spends on its first f of leaves. `farBarkTris` is
 * what the simplifier actually returned (buildFarMesh), not the target. Pure. */
export function farPrefixFor(ranked: TreeRanked, farBarkTris: number, frac: number): number {
  return (
    farBarkTris * 3 +
    ranked.markIndexCount +
    (leafPrefixFor(ranked, frac) - ranked.barkIndexCount)
  );
}

/** P2d step 1: drop the SLIVERS a edge-collapse simplifier leaves behind.
 *
 * meshoptimizer's `simplify` collapses edges on an UNWELDED mesh (ez-tree's
 * branch tubes duplicate their ring vertices), so near the target it emits
 * triangles whose two vertices coincide - measured on the shipped presets:
 * 0.8-1.3 m long edges with a 0.2-10 mm altitude, ~8 per variant, all in the
 * simplified bark. On screen a sub-pixel-wide, metre-long triangle rasterizes
 * as a chain of single pixels along its edge: the "thin dotted white line on
 * the ground, B only" of the P2c `pair_start_crop` (pale birch bark, 60-320 m,
 * where A draws a billboard and has no bark at all).
 *
 * The test is the triangle's ALTITUDE onto its longest edge (`2 * area / edge`):
 * a triangle thinner than `minAltitudeM` metres can never cover a pixel wider
 * than it is tall at any distance the bucket draws, so dropping it costs no
 * silhouette. Pure, unit-tested; the far index and `farBarkTris` are both cut
 * from the filtered array, so the two drawRanges stay exact.
 * How to change safely: raise `minAltitudeM` in config/lod tree3d only if a
 * hairline comes back; the near bucket never runs through here. */
export function dropSliverTris(
  index: Uint32Array,
  position: Float32Array,
  stride: number,
  minAltitudeM: number
): Uint32Array {
  const out = new Uint32Array(index.length);
  let w = 0;
  for (let t = 0; t + 2 < index.length; t += 3) {
    const i0 = index[t]!, i1 = index[t + 1]!, i2 = index[t + 2]!;
    const ax = position[i0 * stride]!, ay = position[i0 * stride + 1]!, az = position[i0 * stride + 2]!;
    const bx = position[i1 * stride]!, by = position[i1 * stride + 1]!, bz = position[i1 * stride + 2]!;
    const cx = position[i2 * stride]!, cy = position[i2 * stride + 1]!, cz = position[i2 * stride + 2]!;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const longest = Math.max(
      Math.hypot(ux, uy, uz),
      Math.hypot(vx, vy, vz),
      Math.hypot(bx - cx, by - cy, bz - cz)
    );
    if (longest <= 0) continue; // a point: never a pixel
    if ((2 * 0.5 * Math.hypot(nx, ny, nz)) / longest < minAltitudeM) continue; // a hairline
    out[w++] = i0;
    out[w++] = i1;
    out[w++] = i2;
  }
  return out.subarray(0, w);
}

/** Write the pass's result onto the merged geometry: reordered index plus the
 * `aRank` / `aLeafC` attributes the tree3d vertex shader reads. */
export function applyTreeRank(
  mesh: THREE.BufferGeometry,
  seed: number,
  variantIndex: number
): TreeRanked {
  const ranked = rankTreeMesh(mesh, seed, variantIndex);
  mesh.setIndex(new THREE.BufferAttribute(ranked.index, 1));
  mesh.setAttribute('aRank', new THREE.BufferAttribute(ranked.aRank, 1));
  mesh.setAttribute('aLeafC', new THREE.BufferAttribute(ranked.aLeafC, 3));
  return ranked;
}

/** The shape of the dynamically-imported `MeshoptSimplifier` (the wasm is only
 * fetched on the tree3d path, so this is a type-only import - no runtime edge). */
export type Simplifier = typeof import('meshoptimizer/simplifier').MeshoptSimplifier;

/** The `far` geometry: the SAME attribute buffers as the ranked mesh, with the
 * bark decimated by meshoptimizer (the brief's ~25 % tris / 0.01 m) and the
 * leaf prefix cut at `leafFrac`. A second geometry, not a drawRange, because a
 * prefix cannot skip the full bark that precedes the leaves - see buildFarIndex.
 * A simplifier that refuses (unsupported wasm, empty result) falls back to the
 * full bark: a heavier far LOD, never a broken one.
 * P2d step 1: the decimated bark then loses its SLIVERS (see dropSliverTris) -
 * the white dotted ground lines the P2c shots showed were exactly these. */
export function buildFarMesh(
  mesh: THREE.BufferGeometry,
  ranked: TreeRanked,
  simplifier: Simplifier,
  leafFrac: number,
  barkTargetFrac: number,
  barkErrorM: number,
  barkSliverM: number,
  markLast = false
): { geo: THREE.BufferGeometry; farBarkTris: number } {
  const barkEnd = ranked.barkIndexCount - ranked.markIndexCount;
  const barkIdx = new Uint32Array(ranked.index.subarray(0, barkEnd));
  const pos = (mesh.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  let farBark: Uint32Array = barkIdx;
  if (simplifier.supported && barkIdx.length > 0) {
    const [simp] = simplifier.simplify(
      barkIdx, pos, 3,
      Math.max(3, Math.round((barkEnd / 3) * barkTargetFrac) * 3),
      barkErrorM
    );
    if (simp.length >= 3) farBark = dropSliverTris(simp, pos, 3, barkSliverM);
  }
  const geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'aPart', 'aBark', 'aHeight', 'aDepth', 'aRank', 'aLeafC']) {
    const a = mesh.getAttribute(name);
    if (a) geo.setAttribute(name, a);
  }
  geo.setIndex(new THREE.BufferAttribute(buildFarIndex(ranked, farBark, leafFrac, markLast), 1));
  if (mesh.boundingBox) geo.boundingBox = mesh.boundingBox;
  if (mesh.boundingSphere) geo.boundingSphere = mesh.boundingSphere;
  return { geo, farBarkTris: farBark.length / 3 };
}

/** The `far` bucket's index buffer: [simplified bark][ground mark][the first
 * `frac` of leaves]. Why a SECOND geometry sharing the attributes and not one
 * more drawRange: a drawRange is a single prefix, and `far` must draw the cheap
 * bark WITHOUT the full bark that sits before the leaves in buffer A - no prefix
 * can skip the middle. Sharing the attribute buffers costs no extra vertex
 * memory (the brief's "second geometry sharing the attributes", chosen and
 * justified here). `simplifiedBark` references the SAME vertex indices. */
export function buildFarIndex(
  ranked: TreeRanked,
  simplifiedBark: Uint32Array,
  frac: number,
  markLast = false
): Uint32Array {
  const leafEnd = leafPrefixFor(ranked, frac);
  const markStart = ranked.barkIndexCount - ranked.markIndexCount;
  const out = new Uint32Array(simplifiedBark.length + ranked.markIndexCount + (leafEnd - ranked.barkIndexCount));
  let w = 0;
  for (const i of simplifiedBark) out[w++] = i;
  // TEMP P2d isolation (?t3hide=mark): the mark LAST, so a bucket's drawRange
  // prefix can exclude it - a middle range cannot be skipped by a prefix.
  if (markLast) {
    for (let i = ranked.barkIndexCount; i < leafEnd; i++) out[w++] = ranked.index[i]!;
    for (let i = markStart; i < ranked.barkIndexCount; i++) out[w++] = ranked.index[i]!;
    return out;
  }
  for (let i = markStart; i < ranked.barkIndexCount; i++) out[w++] = ranked.index[i]!;
  for (let i = ranked.barkIndexCount; i < leafEnd; i++) out[w++] = ranked.index[i]!;
  return out;
}
