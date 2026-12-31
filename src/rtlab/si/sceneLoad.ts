// sceneLoad.ts - S1: the CPU-only scene load. Reads the baked mtree, places the R2 policy forest,
// builds/restores the hero BLAS cache, and derives the tree metrics the whole renderer reads.
// Inputs are config values and a status callback; output is one immutable SceneData object.
// Invariants: no GPU work, no random choices, and boxDist is the single source of tree distance.

import { readMtree, type MtreePack } from './mtree';
import { makePolicyScene } from '../scene';
import { buildAccel, blasKey } from './accel';
import { cacheGet, cachePut } from './buildCache';
import { setSahMaxDepth } from '../bvhSah';
import type { Bvh } from '../bvh';

export interface SceneData {
  pack: MtreePack;
  A: ReturnType<typeof buildAccel>;
  forestBoxes?: Float32Array;
  policyTreeCount: number;
  policyMs: number;
  accelMs: number;
  treeHeight: number[];
  trunkXZ: number[][];
  crownR: number[];
  treeBox: number[][];
  boxDist: (ti: number, x: number, z: number, y?: number) => number;
  treeSize: string[];
  baseMD: number[];
  NT: number;
}

export interface SceneOptions {
  sahDepth: number | null;
  forestN: number;
  forestNear: number;
  slot: boolean;
  /** draw the 4 lab trees (default off: forest only, nothing ray-traced but ground) */
  labTrees: boolean;
  motion: boolean;
  hero: number | null;
  raster: boolean;
  shadowMap: boolean;
  camF: number[];
  lod: number;
  meshDist: Record<string, number>;
  /** FS2: policy centre (game spawn) and the terrain-height re-seat of every tree box. */
  centreXZ?: [number, number];
  groundY?: (x: number, z: number) => number;
  seaLevel?: number;
  /** X8 proof: load our exported forest oak instead of the reference SI tree. */
  mtreeUrl?: string;
  /** X8 I2: our stand's boxes instead of the 282k policy scene (8 floats/tree:
   *  xmin,ymin,zmin,id,xmax,ymax,zmax,pad). Skips makePolicyScene entirely. */
  forestBoxes?: Float32Array;
  /** X8 I2c: the stand's own per-tree 3x4 xforms (12 floats each), not hash-random ones. */
  forestXforms?: Float32Array;
  /** X8 diagnostic: grow the impostor raster proxy box by N metres. */
  forestBoxPad?: number;
  /** X8 I2: tiny bounds JSON (bmin/bmax per SI slot). Overrides the mtree AABBs so
   *  packImpRecords describes OUR 25 m oak without fetching the 92 MB .mtree. */
  boundsUrl?: string;
  result: Record<string, unknown>;
  say: (s: string) => void;
}

export async function loadScene(o: SceneOptions): Promise<SceneData> {
  // X8 I2a: with boundsUrl the SI tier is IMPOSTOR-ONLY. Build an empty mesh pack from the
  // small bounds JSON; no .mtree fetch, no BVH over the reference oak. Only the stand's plant
  // boxes go into the accel. The near trees are drawn by the game's own mesh stand.
  let pack: MtreePack;
  if (o.boundsUrl) {
    const tb = performance.now();
    const j = await (await fetch(o.boundsUrl)).json() as {
      trees: Array<{ name?: string; bmin: [number, number, number]; bmax: [number, number, number] }> };
    pack = { meshes: [], trees: j.trees.map((b, i) => ({ name: b.name ?? `impostor_${i}`,
      bmin: [...b.bmin], bmax: [...b.bmax], parts: [] })) };
    console.error('[F1] impostor-only bounds', JSON.stringify({ url: o.boundsUrl,
      ms: Math.round(performance.now() - tb), slots: pack.trees.length, bmax: pack.trees[0]!.bmax }));
  } else {
    o.say('loading mtree…');
    const tMtree0 = performance.now();
    pack = readMtree(new Uint8Array(await (await fetch(o.mtreeUrl ?? '/si/Tree_Oak_STRAND.mtree')).arrayBuffer()));
    console.error('[F1] mtree', JSON.stringify({ ms: Math.round(performance.now() - tMtree0) }));
  }
  if (o.sahDepth) setSahMaxDepth(o.sahDepth);
  let forestBoxes: Float32Array | undefined, policyTreeCount = 0, policyMs = 0;
  if (o.forestN > 0) {
    const t0 = performance.now();
    if (o.forestBoxes) {
      // X8 I2: stand supplied by the host (same positions as the mesh stand). No policy
      // generation at all - this is where most of the old 282k-seat cost went.
      forestBoxes = o.forestBoxes;
      policyTreeCount = o.forestBoxes.length / 8;
    } else {
      const policy = makePolicyScene(o.centreXZ?.[0] ?? 0, o.centreXZ?.[1] ?? 0);
      policyTreeCount = policy.counts.tree!;
      forestBoxes = policy.box.subarray(0, policyTreeCount * 8);
    }
    const raw = forestBoxes;
    if (o.groundY) {
      // Tree box = [xmin,ymin,zmin,id,xmax,ymax,zmax,_]: lift both y by the ground at the trunk
      // and drop trees whose ground is below sea level (never plant in water).
      const kept: number[] = [];
      for (let i = 0; i < raw.length; i += 8) {
        const x = (raw[i]! + raw[i + 4]!) * 0.5, z = (raw[i + 2]! + raw[i + 6]!) * 0.5;
        const y = o.groundY(x, z);
        if (o.seaLevel !== undefined && y < o.seaLevel) continue;
        const base = kept.length;
        for (let k = 0; k < 8; k++) kept.push(raw[i + k]!);
        kept[base + 1] = y; kept[base + 5] = (kept[base + 5] ?? 0) + y;
      }
      forestBoxes = new Float32Array(kept);
      policyTreeCount = kept.length / 8;
    } else forestBoxes = raw;
    policyMs = performance.now() - t0;
    console.error('[F1] policy', JSON.stringify({ source: o.forestBoxes ? 'stand' : 'policy',
      seated: policyTreeCount, centre: o.centreXZ ?? [0, 0], ms: Math.round(policyMs) }));
  }
  const tAccel0 = performance.now();
  const blasCache = new Map<string, Bvh>(), blasBuilt = new Map<string, Bvh>();
  await Promise.all(pack.meshes.map(async (m) => {
    const k = blasKey(m.positions, m.indices, 3);
    const e = await cacheGet(k);
    if (e) blasCache.set(k, { nodes: e.arrays.nodes as Float32Array, boxes: e.arrays.boxes as Float32Array,
      nodeCount: e.meta.nodeCount as number, maxDepth: e.meta.maxDepth as number });
  }));
  const A = buildAccel(pack, { impostors: true, blasCache, blasBuilt,
    meshCam: o.slot || o.motion ? undefined : { pos: [o.camF[0]!, o.camF[1]!, o.camF[2]!], lod: o.lod, width: 12 },
    hero: o.slot ? undefined : (o.hero !== null ? o.hero : undefined), leafSize: 3,
    rasterHero: o.slot || (o.raster && o.hero !== null), rasterAll: o.slot || undefined, hideTrees: !o.labTrees,
    forest: forestBoxes ? { boxes: forestBoxes, n: o.forestN, inTlas: o.forestNear > 0,
      ...(o.forestXforms ? { xforms: o.forestXforms } : {}),
      ...(o.forestBoxPad ? { boxPad: o.forestBoxPad } : {}) } : undefined });
  const accelMs = performance.now() - tAccel0;
  for (const [k, b] of blasBuilt) await cachePut(k, { meta: { nodeCount: b.nodeCount, maxDepth: b.maxDepth }, arrays: { nodes: b.nodes, boxes: b.boxes } });
  o.result.accelMs = Number(accelMs.toFixed(1));
  o.result.forestInfo = { requested: o.forestN, policyTrees: policyTreeCount,
    placed: A.stats.forestInstances, tlasParts: A.stats.parts };
  console.error('[F1] accel', JSON.stringify({ accelMs: Number(accelMs.toFixed(1)), ...A.stats, forestN: o.forestN, policyTrees: policyTreeCount }));
  const treeHeight = pack.trees.map((t) => t.bmax[1]! - t.bmin[1]!);
  const trunkXZ = A.treeOffsets.map((p) => [p[0]!, p[2]!]);
  const crownR = pack.trees.map((t) => Math.max(t.bmax[0]! - t.bmin[0]!, t.bmax[2]! - t.bmin[2]!) * 0.5);
  const treeBox = pack.trees.map((t, i) => [t.bmin[0]! + A.treeOffsets[i]![0]!, t.bmin[2]! + A.treeOffsets[i]![2]!,
    t.bmax[0]! + A.treeOffsets[i]![0]!, t.bmax[2]! + A.treeOffsets[i]![2]!]);
  // XZ distance to the crown box; a box with a Y span (forest slots: [.., minY, maxY]) adds height.
  const boxDist = (ti: number, x: number, z: number, y?: number): number => {
    const b = treeBox[ti]! as number[];
    const dx = Math.max(b[0]! - x, 0, x - b[2]!), dz = Math.max(b[1]! - z, 0, z - b[3]!);
    const dy = b.length > 4 && y !== undefined ? Math.max(b[4]! - y, 0, y - b[5]!) : 0;
    return Math.hypot(dx, dz, dy);
  };
  console.error('[C16] trunks', JSON.stringify(trunkXZ.map((p, i) => ({ tree: i,
    x: Number(p[0]!.toFixed(2)), z: Number(p[1]!.toFixed(2)), crownR: Number(crownR[i]!.toFixed(2)) }))));
  const treeSize = treeHeight.map((h) => h < 9 ? 'small' : (h < 15 ? 'medium' : 'big'));
  const baseMD = treeSize.map((z) => o.meshDist[z]!);
  o.say(`accel ${A.stats.parts} parts, leaf mesh ${pack.meshes.length - 1}`);
  return { pack, A, ...(forestBoxes ? { forestBoxes } : {}), policyTreeCount, policyMs, accelMs, treeHeight, trunkXZ, crownR, treeBox,
    boxDist, treeSize, baseMD, NT: A.treeOffsets.length };
}
