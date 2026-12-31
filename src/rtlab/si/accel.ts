/* accel.ts - P1 L2: software BLAS/TLAS for the oak, in the SAME byte layout the WGSL
 * traversal and the CPU oracle read (bvhSah.ts nodes: bmin.xyz|a, bmax.xyz|b, 32 B).
 * Inputs: a parsed MtreePack. Outputs: concatenated node/box/vertex/index buffers plus
 * instance records {wto mat4x4f, otw mat4x4f, meta u32x4} and per-mesh metadata.
 * Invariants: a leaf node has a = first|0x80000000, b = count; interior a/b are child
 * node indices into the GLOBAL node array. Instance meta = (blasNodeBase, mesh, part,
 * kind) with kind 0 = triangle part, 1 = plant AABB, 2 = terrain, 3 = closed test box.
 * How to change safely: trace.wgsl, traceOracle.ts and this file must agree on every
 * stride; the unit test checks the oracle against brute force on a tiny pack. */
import { buildBvhSah } from '../bvhSah';
import { hashArrays } from './buildCache';
import type { Bvh } from '../bvh';
import { hash3 } from '../scene';
import type { MtreePack, MtreeTree } from './mtree';

export interface GpuAccel {
  /** world translation of each tree (SI gallery placement). */
  treeOffsets: number[][];
  /** per tree: true when its mesh parts are in the TLAS. */
  meshTrees: boolean[];
  /** rasterHero: instance indices of the hero's parts, grouped by mesh. */
  heroByMesh: Map<number, number[]>;
  /** C1.3c: when rasterAll, raster instance rows for EVERY tree, grouped by tree then mesh. */
  heroByTree: Map<number, Map<number, number[]>>;
  /** Float32 (8 per node), u32 view at +3/+7. */
  nodes: Float32Array;
  /** Float32 (8 per primitive): bmin.xyz, id(u32), bmax.xyz, pad. */
  boxes: Float32Array;
  /** Concatenated mesh vertex positions (xyz). */
  verts: Float32Array;
  /** Concatenated triangle indices. */
  indices: Uint32Array;
  /** 4 floats/vertex: xyz interpolated shading normal, w = SI leafId (material byte >> 2). */
  normals: Float32Array;
  /** Per-triangle material byte (0 bark, 1 leaf, 2 terrain). */
  mats: Uint8Array;
  /** SI tree seed for each instance (treeTint / per-leaf variation). */
  seeds: Uint32Array;
  /** TLAS nodes (same 32 B layout, node indices local to this array). */
  tlasNodes: Float32Array;
  /** TLAS primitive boxes (part AABBs, id = instance index). */
  tlasBoxes: Float32Array;
  /** F2a: forest impostor instance indices and world AABBs (2 vec4 each), kept OUT of the TLAS. */
  forestRows: number[];
  forestBoxes: Float32Array;
  /** 36 floats per instance: 0-15 wto, 16-31 otw, 32-35 meta as u32. */
  instances: Float32Array;
  /** 8 u32 per mesh: vertBase, idxBase, triCount, blasNodeBase, blasBoxBase, 0,0,0. */
  meshInfo: Uint32Array;
  /** Node/base counts and MEASURED tree depths (binned SAH buildBvhSah). */
  /** SI renderer.rs prepends 1 terrain instance + one per 192 m plant cluster. gl_InstanceID
   *  of a tree part is therefore this many greater than our tree-part index. */
  staticCount: number;
  stats: { meshes: number; parts: number; blasNodes: number; tlasNodes: number; maxNode: number;
    blasDepth: number; tlasDepth: number; blasTris: number; forestInstances: number };
}

/** buildBvhSah writes bounds contiguously (bmin,bmax at floats 0..5), but the shader's
 *  Node is [bmin.xyz, a(u32), bmax.xyz, b(u32)]. Recompute every node's bounds from its
 *  children BEFORE child indices are rebased to global values. */
function fixNodeBounds(nodes: Float32Array, boxes: Float32Array): void {
  const nu = new Uint32Array(nodes.buffer), n = nodes.length / 8;
  for (let i = n - 1; i >= 0; i--) {
    const o = i * 8, a = nu[o + 3]!, b = nu[o + 7]!;
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    if ((a & 0x80000000) !== 0) {
      const first = a & 0x7fffffff;
      for (let j = first; j < first + b; j++) {
        const p = j * 8;
        mnx = Math.min(mnx, boxes[p]!); mny = Math.min(mny, boxes[p + 1]!); mnz = Math.min(mnz, boxes[p + 2]!);
        mxx = Math.max(mxx, boxes[p + 4]!); mxy = Math.max(mxy, boxes[p + 5]!); mxz = Math.max(mxz, boxes[p + 6]!);
      }
    } else {
      for (const child of [a, b]) {
        const c = child * 8;
        mnx = Math.min(mnx, nodes[c]!); mny = Math.min(mny, nodes[c + 1]!); mnz = Math.min(mnz, nodes[c + 2]!);
        mxx = Math.max(mxx, nodes[c + 4]!); mxy = Math.max(mxy, nodes[c + 5]!); mxz = Math.max(mxz, nodes[c + 6]!);
      }
    }
    nodes[o] = mnx; nodes[o + 1] = mny; nodes[o + 2] = mnz;
    nodes[o + 4] = mxx; nodes[o + 5] = mxy; nodes[o + 6] = mxz;
  }
}

/** Float32 tri soup -> primitive boxes (bmin.xyz, id, bmax.xyz, pad). */
function triBoxes(verts: Float32Array, indices: Uint32Array, base: number, count: number): Float32Array {
  const out = new Float32Array(count * 8);
  for (let t = 0; t < count; t++) {
    const o = t * 8;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const vi = (indices[base + t * 3 + k] ?? 0) * 3;
      const x = verts[vi] ?? 0, y = verts[vi + 1] ?? 0, z = verts[vi + 2] ?? 0;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
    }
    out.set([x0, y0, z0, 0, x1, y1, z1, 0], o);
    new Uint32Array(out.buffer)[o + 3] = t >>> 0; // primitive id lives at float 3
  }
  return out;
}

/** One world-space AABB primitive (used for plant boxes, terrain and the closed test box). */
function aabb(min: readonly number[], max: readonly number[], id: number): Float32Array {
  const b = new Float32Array(8);
  b.set([min[0]!, min[1]!, min[2]!, 0, max[0]!, max[1]!, max[2]!, 0]);
  new Uint32Array(b.buffer)[3] = id >>> 0;
  return b;
}

/** 3x4 row-major (SI mtree xform) -> WGSL mat4x4f column-major floats [0..15]. */
export function mat4FromXform(m: Float32Array): Float32Array {
  return new Float32Array([
    m[0]!, m[4]!, m[8]!, 0, m[1]!, m[5]!, m[9]!, 0, m[2]!, m[6]!, m[10]!, 0,
    m[3]!, m[7]!, m[11]!, 1
  ]);
}
/** Inverse 3x4 row-major affine -> mat4x4f (rigid+scale; no shear in our tree parts). */
export function inverseMat4(m: Float32Array): Float32Array {
  const r = new Float32Array([m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!]);
  const det = r[0]! * (r[4]! * r[8]! - r[5]! * r[7]!) - r[1]! * (r[3]! * r[8]! - r[5]! * r[6]!) + r[2]! * (r[3]! * r[7]! - r[4]! * r[6]!);
  if (Math.abs(det) < 1e-12) return new Float32Array(16);
  const inv = 1 / det;
  const cof = [
    r[4]! * r[8]! - r[5]! * r[7]!, r[2]! * r[7]! - r[1]! * r[8]!, r[1]! * r[5]! - r[2]! * r[4]!,
    r[5]! * r[6]! - r[3]! * r[8]!, r[0]! * r[8]! - r[2]! * r[6]!, r[2]! * r[3]! - r[0]! * r[5]!,
    r[3]! * r[7]! - r[4]! * r[6]!, r[1]! * r[6]! - r[0]! * r[7]!, r[0]! * r[4]! - r[1]! * r[3]!
  ];
  const t = new Float32Array([m[3]!, m[7]!, m[11]!]);
  const out = new Float32Array(16);
  for (let c = 0; c < 3; c++) for (let row = 0; row < 3; row++)
    out[c * 4 + row] = cof[row * 3 + c]! * inv; // adjugate = transpose(cofactor)
  for (let row = 0; row < 3; row++)
    out[12 + row] = -(out[row]! * t[0]! + out[4 + row]! * t[1]! + out[8 + row]! * t[2]!);
  out[15] = 1;
  return out;
}

/** Build all acceleration structures. Tree parts use their own BLAS; plant boxes, terrain
 *  and a closed cube get AABB instances so the same TLAS covers every candidate kind. */
/** Cache key of one mesh BLAS (bump the version when buildBvhSah / triBoxes change). */
export const BLAS_CACHE_VERSION = 1;
export function blasKey(positions: Float32Array, indices: Uint32Array, leafSize: number): string {
  return `blas${BLAS_CACHE_VERSION}_l${leafSize}_${hashArrays(positions, indices)}`;
}
/** A 1 mm box 10 km below the ground: keeps an instance's index while no ray can reach it. */
function parkedBox(id: number): Float32Array {
  return aabb([0, -1e4, 0], [1e-3, -1e4 + 1e-3, 1e-3], id);
}
/** World AABB of a whole tree placed at offset o, or a parked box when the tree is hidden. */
function treeBox(t: { bmin: ArrayLike<number>; bmax: ArrayLike<number> }, o: number[], id: number, hidden?: boolean): Float32Array {
  if (hidden) return parkedBox(id);
  return aabb([t.bmin[0]! + o[0]!, t.bmin[1]! + o[1]!, t.bmin[2]! + o[2]!], [t.bmax[0]! + o[0]!, t.bmax[1]! + o[1]!, t.bmax[2]! + o[2]!], id);
}

/** X8 I2c: one forest instance transform. With the stand's xforms we use its exact yaw/scale
 *  (so the impostor is the same tree as the mesh), otherwise the SI-page hash-random policy.
 *  Row-major 3x4; the game's makeRotationY rows are [c,0,s] / [0,1,0] / [-s,0,c]. */
function forestXform(i: number, x: number, y0: number, z: number, h: number,
  fx: Float32Array | undefined, t: MtreeTree): Float32Array {
  if (fx) { const m = fx.slice(i * 12, i * 12 + 12); m[7] = y0; return m; }
  const yaw = hash3(i, 0, 33) * 2 * Math.PI, k = 0.85 + hash3(i, 0, 32) * 0.3;
  const sc = k * h / Math.max(1e-6, t.bmax[1]! - t.bmin[1]!);
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  return new Float32Array([c * sc, 0, sn * sc, x, 0, sc, 0, y0, -sn * sc, 0, c * sc, z]);
}

/** X8 diagnostic: grow a forest proxy box by N metres (tests crown clipping in the raster). */
function padBox(mn: number[], mx: number[], pad: number): void {
  for (let k = 0; k < 3; k++) { mn[k]! -= pad; mx[k]! += pad; }
}

export function buildAccel(pack: MtreePack, opts: { maxParts?: number; gallery?: boolean; bakeTree?: number; /** bake only: scale leaf cards about their own origin (user 11-21: 2x leaf area) */ leafScale?: number; impostors?: boolean;
  /** SI LOD state: a tree's mesh parts enter the TLAS only while its meshFade can be > 0
   *  (dist/scale < lod + width/2, bandFade2), as SI rebuilds its TLAS on LOD-state change. */
  meshCam?: { pos: number[]; lod: number; width: number } | undefined;
  /** hero mode: only this tree index keeps mesh parts; all others are impostor-only. */
  hero?: number | undefined;
  /** the 4 lab trees are not drawn: no mesh parts, their impostor/plant boxes parked below the
   *  ground (instance rows and plants[] records stay, the forest variants use them), no clearing. */
  hideTrees?: boolean;
  /** max prims per BVH2 leaf (CWBVH needs <= 3). */
  leafSize?: number | undefined;
  /** hero tree is rasterised: its parts get instance rows but stay out of the TLAS. */
  rasterHero?: boolean | undefined;
  /** C1.3c: give every tree raster rows kept out of the TLAS (all trees impostor in the TLAS). */
  rasterAll?: boolean | undefined;
  /** F1: R2 policy forest as impostor-only TLAS instances. boxes = first n tree rows of
   *  makePolicyScene(0,0).box (x,z,h per 8 floats). n<=0 disables. */
  forest?: { boxes: Float32Array; n: number; /** user 21:40 split: near trees ray-traced (F1 path) -> keep them in the TLAS */ inTlas?: boolean;
    /** X8 I2c: the mesh stand's own row-major 3x4 xforms, 12 floats per tree. */
    xforms?: Float32Array;
    /** X8 diagnostic: grow each forest proxy box by N metres to test crown clipping. */
    boxPad?: number } | undefined;
  /** Load cache (buildCache.ts): per-mesh BLAS by blasKey(); hits skip buildBvhSah, misses are
   *  built and recorded in `blasBuilt` for the caller to store. */
  blasCache?: Map<string, Bvh> | undefined; blasBuilt?: Map<string, Bvh> | undefined } = {}): GpuAccel {
  const vertChunks: Float32Array[] = [], idxChunks: Uint32Array[] = [], nrmChunks: Float32Array[] = [], matChunks: Uint8Array[] = [];
  const blasNodes: Float32Array[] = [], blasBoxes: Float32Array[] = [];
  const meshInfo = new Uint32Array(pack.meshes.length * 8);
  let vBase = 0, iBase = 0, nodeBase = 0, blasBoxBase = 0, blasDepth = 0;
  for (let mi = 0; mi < pack.meshes.length; mi++) {
    const m = pack.meshes[mi]!;
    vertChunks.push(m.positions); idxChunks.push(m.indices); nrmChunks.push(m.normals); matChunks.push(m.materials);
    const bk = blasKey(m.positions, m.indices, opts.leafSize ?? 4);
    let b = opts.blasCache?.get(bk);
    if (!b) {
      const boxes = triBoxes(m.positions, m.indices, 0, m.indices.length / 3);
      b = buildBvhSah(boxes, opts.leafSize ?? 4);
      // store the RAW build (before fixNodeBounds / rebasing below mutate it in place)
      opts.blasBuilt?.set(bk, { nodes: b.nodes.slice(), boxes: b.boxes.slice(), nodeCount: b.nodeCount, maxDepth: b.maxDepth });
    }
    blasDepth = Math.max(blasDepth, b.maxDepth);
    fixNodeBounds(b.nodes, b.boxes);
    // rebase child indices into the global node array
    const nu = new Uint32Array(b.nodes.buffer);
    for (let i = 0; i < b.nodeCount * 8; i += 8) {
      // LEAF: a = first|0x80000000 and b = primitive COUNT. b is NOT a child index —
      // rebasing it made leaves walk ~86k boxes into the next mesh (the P1 prim bug).
      if ((nu[i + 3]! & 0x80000000) !== 0) continue;
      nu[i + 3] = (nu[i + 3]! + nodeBase) >>> 0;
      nu[i + 7] = (nu[i + 7]! + nodeBase) >>> 0;
    }
    // primitive ids are global triangle indices
    const bu = new Uint32Array(b.boxes.buffer);
    for (let i = 0; i < b.boxes.length / 8; i++) bu[i * 8 + 3] = (bu[i * 8 + 3]! + iBase / 3) >>> 0;
    blasNodes.push(b.nodes); blasBoxes.push(b.boxes);
    meshInfo.set([vBase, iBase, m.indices.length / 3, nodeBase, blasBoxBase], mi * 8);
    vBase += m.positions.length / 3; iBase += m.indices.length;
    nodeBase += b.nodeCount; blasBoxBase += b.boxes.length / 8;
  }

  const meshTrees = pack.trees.map(() => true);
  const heroByMesh = new Map<number, number[]>(); const heroSet = new Set<number>();
  const heroByTree = new Map<number, Map<number, number[]>>();
  // TLAS primitives: one per tree part (+ plant boxes / terrain / closed test box).
  // SI world.rs::gallery places each variant in a row on flat ground (1.5 m gaps). The
  // .mtree tree data is in LOCAL space; without this placement all four variants are
  // stacked at the origin (P2 showed 2 oaks, not 4). Compute the same offsets as SI.
  const widths = pack.trees.map((t) => t.bmax[0]! - t.bmin[0]! + 1.5);
  const depth = Math.max(...pack.trees.map((t) => t.bmax[2]! - t.bmin[2]!));
  const totalW = widths.reduce((a, b) => a + b, 0);
  const place = pack.trees.map((t, i) => {
    let x = -totalW * 0.5;
    for (let j = 0; j < i; j++) x += widths[j]!;
    return [x + widths[i]! * 0.5 - (t.bmin[0]! + t.bmax[0]!) * 0.5,
      0,
      -depth * 0.5 - (t.bmin[2]! + t.bmax[2]!) * 0.5];
  });
  // The P1 unit fixture is authored at the origin; keep it there when asked.
  const off = (ti: number): number[] => (opts.gallery === false || opts.bakeTree !== undefined) ? [0, 0, 0] : place[ti]!;
  const partBoxes: Float32Array[] = [];
  const instanceRows: Float32Array[] = [];
  let parts = 0;
  const maxParts = opts.maxParts ?? Infinity;
  for (let ti = 0; ti < pack.trees.length; ti++) {
    if (opts.bakeTree !== undefined && ti !== opts.bakeTree) continue;
    const tree = pack.trees[ti]!;
    const o = off(ti);
    if ((opts.hideTrees && !opts.rasterAll) || (opts.hero !== undefined && ti !== opts.hero)) { meshTrees[ti] = false; continue; }
    if (opts.rasterAll) meshTrees[ti] = false; // all trees are impostor-only in the TLAS
    if (opts.meshCam && opts.hero === undefined && !opts.rasterAll) {
      const c = [0, 1, 2].map((k) => (tree.bmin[k]! + tree.bmax[k]!) / 2 + o[k]!);
      const scale = Math.max(0.25, Math.min(1.2, (tree.bmax[1]! - tree.bmin[1]!) / 16));
      const dist = Math.hypot(c[0]! - opts.meshCam.pos[0]!, c[1]! - opts.meshCam.pos[1]!, c[2]! - opts.meshCam.pos[2]!) / scale;
      if (dist >= opts.meshCam.lod + 0.5 * opts.meshCam.width) { meshTrees[ti] = false; continue; }
    }
    for (const part of tree.parts) {
      if (parts >= maxParts) break;
      const mesh = pack.meshes[part.mesh]!;
      // leafScale: leaf parts (every triangle material 1) get their 3x3 scaled about the part origin.
      let pxf = part.xform;
      const ls = opts.leafScale ?? 1;
      if (ls !== 1 && mesh.materials.length > 0 && mesh.materials.every((mt) => mt === 1)) {
        pxf = new Float32Array(part.xform);
        for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) pxf[k] = pxf[k]! * ls;
      }
      // transform the mesh AABB corners by the part xform (row-major 3x4)
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = mesh.positions[i]!, y = mesh.positions[i + 1]!, z = mesh.positions[i + 2]!;
        const m = pxf;
        const p = [m[0]! * x + m[1]! * y + m[2]! * z + m[3]!, m[4]! * x + m[5]! * y + m[6]! * z + m[7]!, m[8]! * x + m[9]! * y + m[10]! * z + m[11]!];
        for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k]!, p[k]!); mx[k] = Math.max(mx[k]!, p[k]!); }
      }
      partBoxes.push(opts.hideTrees ? parkedBox(parts) : aabb([mn[0]! + o[0]!, mn[1]! + o[1]!, mn[2]! + o[2]!],
        [mx[0]! + o[0]!, mx[1]! + o[1]!, mx[2]! + o[2]!], parts));
      // gallery placement is a pure translation: add it to the part's 3x4 translation.
      const placed = new Float32Array(pxf);
      placed[3] = placed[3]! + o[0]!; placed[7] = placed[7]! + o[1]!; placed[11] = placed[11]! + o[2]!;
      const row = new Float32Array(36), ru = new Uint32Array(row.buffer);
      // slots 0-15 = wto (world->object): the shader/oracle transform world rays by this;
      // slots 16-31 = otw (object->world): used for positions/normals at the hit.
      row.set(inverseMat4(placed), 0);
      row.set(mat4FromXform(placed), 16);
      ru.set([meshInfo[part.mesh * 8 + 3]!, part.mesh, ti, 0], 32); // z = tree index (LOD state)
      instanceRows.push(row);
      if (opts.rasterHero && (opts.rasterAll || ti === opts.hero)) {
        heroSet.add(parts);
        const l = heroByMesh.get(part.mesh) ?? []; l.push(parts); heroByMesh.set(part.mesh, l);
        if (opts.rasterAll) {
          let tm = heroByTree.get(ti); if (!tm) { tm = new Map(); heroByTree.set(ti, tm); }
          const tl = tm.get(part.mesh) ?? []; tl.push(parts); tm.set(part.mesh, tl);
        }
      }
      parts++;
    }
  }
  // plant AABB, terrain, closed cube (leak test) — kind 1/2/3, no BLAS.
  const extra: Array<{ b: Float32Array; xf: Float32Array; kind: number }> = [];
  let extraId = parts;
  const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  for (let ti = 0; ti < pack.trees.length; ti++) {
    if (opts.bakeTree !== undefined) break;
    const tree = pack.trees[ti]!, o = off(ti);
    extra.push({ b: treeBox(tree, o, extraId++, opts.hideTrees), xf: ident, kind: 1 });
  }
  // The bake TLAS holds only the tree's mesh parts (SI renderer.rs 1419), no terrain/test box.
  if (opts.bakeTree === undefined) {
    // F1: ground must cover the policy forest square (~1 km); 600 m was the gallery-only extent.
    extra.push({ b: aabb([-1200, -0.5, -1200], [1200, 0, 1200], extraId++), xf: ident, kind: 2 });
    extra.push({ b: aabb([-2, 8, -2], [2, 12, 2], extraId), xf: ident, kind: 3 });
  }
  for (const e of extra) {
    partBoxes.push(e.b);
    const row = new Float32Array(36), ru = new Uint32Array(row.buffer);
    row.set(inverseMat4(e.xf), 0); row.set(mat4FromXform(e.xf), 16);
    ru.set([0xffffffff, 0xffffffff, parts, e.kind], 32);
    instanceRows.push(row); parts++;
  }
  // P4: one plant AABB per tree (kind 4), mi.z = tree index, for the impostor march.
  if (opts.impostors && opts.bakeTree === undefined) {
    for (let ti = 0; ti < pack.trees.length; ti++) {
      const t = pack.trees[ti]!, o = off(ti);
      partBoxes.push(treeBox(t, o, parts, opts.hideTrees));
      const row = new Float32Array(36), ru = new Uint32Array(row.buffer);
      // wto = world -> tree-local (translation by -o); otw = tree-local -> world.
      const invO = [-o[0]!, -o[1]!, -o[2]!];
      row.set(mat4FromXform(new Float32Array([1, 0, 0, invO[0]!, 0, 1, 0, invO[1]!, 0, 0, 1, invO[2]!])), 0);
      row.set(mat4FromXform(new Float32Array([1, 0, 0, o[0]!, 0, 1, 0, o[1]!, 0, 0, 1, o[2]!])), 16);
      ru.set([0, 0, ti, 4], 32);
      instanceRows.push(row); parts++;
    }
  }
  // F1: R2 D2 forest - one impostor instance per policy tree, behind ?forest=N. Placement and
  // variant/hash follow r2DemoMain.ts:112-136 verbatim. Kind 5 = forest impostor: same march as
  // kind 4 but NOT suppressed by a hero tree's mesh fade (different mi.z namespace would need a
  // larger plants[] array). Clearing: skip trunks within 30 m of any hero trunk.
  let forestInstances = 0;
  const forestSeeds: number[] = [];
  const forestRows: number[] = [];
  const fbList: number[] = [];
  if (opts.forest && opts.forest.n > 0 && opts.bakeTree === undefined) {
    const fb = opts.forest.boxes, n = Math.min(opts.forest.n, fb.length / 8);
    const trunks = opts.hideTrees ? [] : pack.trees.map((_, ti) => off(ti));
    for (let i = 0; i < n; i++) {
      const s = fb.subarray(i * 8, i * 8 + 8);
      const x = (s[0]! + s[4]!) * 0.5, z = (s[2]! + s[6]!) * 0.5, h = s[5]! - s[1]!;
      // FS2: the seated box ymin is the terrain height at the trunk (SI-page boxes use 0).
      const y0 = s[1]!;
      let clear = true;
      for (const o of trunks) if (Math.hypot(x - o[0]!, z - o[2]!) < 30) { clear = false; break; }
      if (!clear) continue;
      const fx = opts.forest.xforms, variant = fx ? 0 : 1 + Math.floor(hash3(i, 0, 31) * 3);
      const t = pack.trees[Math.min(variant, pack.trees.length - 1)]!, xf = forestXform(i, x, y0, z, h, fx, t);
      // §10.1: AABB from the FULL 3x4 (lean + mirrored yaw), not a yaw/scale shortcut.
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const lx of [t.bmin[0]!, t.bmax[0]!]) for (const ly of [t.bmin[1]!, t.bmax[1]!]) for (const lz of [t.bmin[2]!, t.bmax[2]!]) {
        const wx = xf[0]! * lx + xf[1]! * ly + xf[2]! * lz + xf[3]!;
        const wy = xf[4]! * lx + xf[5]! * ly + xf[6]! * lz + xf[7]!;
        const wz = xf[8]! * lx + xf[9]! * ly + xf[10]! * lz + xf[11]!;
        mn[0] = Math.min(mn[0]!, wx); mn[1] = Math.min(mn[1]!, wy); mn[2] = Math.min(mn[2]!, wz);
        mx[0] = Math.max(mx[0]!, wx); mx[1] = Math.max(mx[1]!, wy); mx[2] = Math.max(mx[2]!, wz);
      }
      if (opts.forest.boxPad) padBox(mn, mx, opts.forest.boxPad);
      // F2a: the raster vis pass draws far forest trees. User 21:40 'high quality impostor near,
      // cheap far': with forest.inTlas the boxes ALSO enter the TLAS, and the shader ray-traces
      // only trees within FOREST_NEAR of the camera (the accepted F1 look), raster the rest.
      if (opts.forest?.inTlas) partBoxes.push(aabb(mn, mx, parts));
      fbList.push(mn[0]!, mn[1]!, mn[2]!, 0, mx[0]!, mx[1]!, mx[2]!, 0);
      forestRows.push(parts);
      const row = new Float32Array(36), ru = new Uint32Array(row.buffer);
      row.set(inverseMat4(xf), 0); row.set(mat4FromXform(xf), 16);
      ru.set([0, 0, variant, 5], 32); // mi.z = variant (plants[] slot), mi.w = 5 = forest
      instanceRows.push(row); forestSeeds.push(Math.floor(hash3(i, 0, 34) * 0xffffffff)); parts++;
      forestInstances++;
    }
  }
  const tlasBoxList = heroSet.size ? partBoxes.filter((_, i) => !heroSet.has(i)) : partBoxes;
  const allBoxes = new Float32Array(tlasBoxList.length * 8);
  tlasBoxList.forEach((b, i) => allBoxes.set(b, i * 8));
  const tlas = buildBvhSah(allBoxes, opts.leafSize ?? 4);
  fixNodeBounds(tlas.nodes, tlas.boxes);
  // TLAS nodes stay at 0..tlas.nodeCount-1 (separate array from BLAS nodes in the shader).

  const verts = new Float32Array(vBase * 3), indices = new Uint32Array(iBase);
  // SI tri.rchit reads leafId from the material byte (mbyte >> 2). Pack it into the spare 4th
  // component of the normal vec4 so the leaf hash uses the REAL per-leaf id, not a stand-in 0.
  const normals = new Float32Array(vBase * 4), mats = new Uint8Array(iBase / 3);
  let vo = 0, io = 0, voff = 0;
  for (let i = 0; i < vertChunks.length; i++) {
    const vc = vertChunks[i]!.length, nrm = nrmChunks[i]!.subarray(0, vc);
    for (let k = 0; k < vc; k += 3) {
      const o = (vo + k) / 3 * 4;
      normals[o] = nrm[k]!; normals[o + 1] = nrm[k + 1]!; normals[o + 2] = nrm[k + 2]!;
    }
    mats.set(matChunks[i]!, io / 3);
    const chunk = idxChunks[i]!, mb = matChunks[i]!;
    for (let t = 0; t < chunk.length; t += 3) {
      const lid = (mb[t / 3]! >> 2) >>> 0;
      for (let k = 0; k < 3; k++) normals[((vo + chunk[t + k]! * 3) / 3) * 4 + 3] = lid;
    }
    verts.set(vertChunks[i]!, vo);
    for (let k = 0; k < chunk.length; k++) indices[io + k] = chunk[k]! + voff;
    vo += vc; io += chunk.length; voff += vc / 3;
  }
  // SI renderer.rs::build_clusters groups tree centres into 192 m cells; static_insts = terrain
  // plus one instance per distinct cell. Tree parts follow them in the TLAS instance list.
  const CLUSTER = 192;
  const keys = new Set<string>();
  for (let ti = 0; ti < pack.trees.length; ti++) {
    const t = pack.trees[ti]!, o = off(ti);
    const cx = (t.bmin[0]! + t.bmax[0]!) * 0.5 + o[0]!;
    const cz = (t.bmin[2]! + t.bmax[2]!) * 0.5 + o[2]!;
    keys.add(`${Math.floor(cz / CLUSTER)},${Math.floor(cx / CLUSTER)}`);
  }
  const staticCount = 1 + keys.size;
  const nodes = new Float32Array(nodeBase * 8);
  let no = 0; for (const b of blasNodes) { nodes.set(b, no); no += b.length; }
  const boxes = new Float32Array(blasBoxBase * 8);
  let bo = 0; for (const b of blasBoxes) { boxes.set(b, bo); bo += b.length; }
  // SI world.rs::gallery assigns seed=0 to every tree, so instSeed()==0 and treeTint() is
  // identity. (Non-zero seeds only occur in the grown forest, not in the gallery scene.)
  const VAR_SEEDS = [0, 0, 0, 0];
  const seeds = new Uint32Array(parts);
  let treeParts = 0;
  for (let ti = 0; ti < pack.trees.length; ti++) {
    const np = pack.trees[ti]!.parts.length;
    for (let j = 0; j < np; j++) seeds[treeParts + j] = VAR_SEEDS[ti % 4]!;
    treeParts += np;
  }
  // only the trailing AABB proxies (plant/terrain/box) have no tree seed.
  for (let i = treeParts; i < parts; i++) seeds[i] = 0;
  // F1: forest instances get a hash seed (R2 tint is impostor shading-only, not applied yet).
  for (let j = 0; j < forestInstances; j++) seeds[parts - forestInstances + j] = forestSeeds[j]!;
  const instances = new Float32Array(instanceRows.length * 36);
  instanceRows.forEach((r, i) => instances.set(r, i * 36));

  return { heroByMesh, heroByTree, meshTrees, treeOffsets: pack.trees.map((_, i) => off(i)), nodes, boxes, verts, indices, normals, mats, seeds, staticCount, tlasNodes: tlas.nodes, tlasBoxes: tlas.boxes, instances, meshInfo,
    forestRows, forestBoxes: new Float32Array(fbList),
    stats: { meshes: pack.meshes.length, parts, blasNodes: nodeBase, tlasNodes: tlas.nodeCount,
      blasDepth, tlasDepth: tlas.maxDepth, blasTris: iBase / 3, forestInstances,
      maxNode: new Uint32Array(tlas.nodes.buffer).reduce((m, v, i) => i % 8 === 3 || i % 8 === 7 ? Math.max(m, v & 0x7fffffff) : m, 0) } };
}
