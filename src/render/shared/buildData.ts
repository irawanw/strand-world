/* buildData.ts - OAK4 Step B1: the WORKER-SAFE data stage of a tree build.
 * Purpose: grow a tree from a profile and reduce it to PLAIN DATA (typed arrays + small plain
 *   objects) that can be structured-cloned / transferred out of a Web Worker. Nothing here
 *   imports three.js, touches window/document, or reads a clock (determinism rule).
 * Inputs: a TreeProfile + seed (+ optional year cap). Outputs: TreeData (see below).
 * Invariants: the same (profile, seed, years) gives bit-identical arrays; every typed array is
 *   transferable; BUILD_VERSION changes whenever this data contract or its tuning changes so a
 *   cached build from an older version is rejected.
 * How to change safely: bump BUILD_VERSION and update buildData.test.ts golden checksum when any
 *   stage here (grow/chains/wind/placement) is retuned. The assembly stage (buildSCTubes,
 *   buildLeafTier, materials) lives in the main thread and is NOT part of this module. */
import { growTree, profileHash } from '../../config/trees/profile';
import type { TreeProfile } from '../../config/trees/profile';
import { growTo } from '../veg/tree/grow';
import { pipeRadii } from '../veg/tree/radii';
import { buildChains } from '../veg/tree/chains';
import { OAK_SC_TUBES_V1 } from '../../config/oakSC';
import type { SCResult, SCStats } from '../veg/spaceColonize';
import { buildWindAxes } from './windAxes';
import type { WindAxes } from './windAxes';
import { placeLeaves } from '../veg/tree/leaves';
import type { LeafInstance } from '../veg/tree/leaves';

/** Bump on ANY change to this data stage (arrays or their meaning). The cache key includes it. */
export const BUILD_VERSION = 1;

/** Number of Float32 slots per packed leaf. Order documented in packLeaves. */
export const LEAF_STRIDE = 23;

/** The serialisable result of the data stage. All typed arrays are transferables. */
export interface TreeData {
  v: number;
  key: string;
  /** wood scaffold, exactly the SCResult stageOakSC/buildSCTubes expect. */
  sc: SCResult;
  /** this tree's measured trunk radius + height (the builder normalises from these). */
  o: { trunkRadiusM: number; heightM: number };
  /** hierarchical-wind axis table (already built from the same node arrays as the wood). */
  wind: WindAxes;
  /** packed leaf placements (LEAF_STRIDE floats each). */
  leaves: Float32Array;
  leafCount: number;
  /** small report values printed by the harness / shown in the lab panel. */
  meta: {
    years: number; heightM: number; metamers: number; tips: number; nodes: number;
    eligibleShoots: number; leafShoots: number; maxPerShoot: number;
    minLight: number; meanLight: number; normalBend: number;
  };
}

/** LeafInstance -> 23 floats. Pure so it can be tested in Node with the golden checksum. */
export function packLeaves(items: readonly LeafInstance[]): Float32Array {
  const out = new Float32Array(items.length * LEAF_STRIDE);
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!, o = i * LEAF_STRIDE;
    out[o] = it.p[0]; out[o + 1] = it.p[1]; out[o + 2] = it.p[2];
    out[o + 3] = it.clump[0]; out[o + 4] = it.clump[1]; out[o + 5] = it.clump[2];
    out[o + 6] = it.rank; out[o + 7] = it.turnRank; out[o + 8] = it.densityRank; out[o + 9] = it.birth;
    out[o + 10] = it.axis[0]; out[o + 11] = it.axis[1]; out[o + 12] = it.axis[2];
    out[o + 13] = it.face[0]; out[o + 14] = it.face[1]; out[o + 15] = it.face[2];
    out[o + 16] = it.u[0]; out[o + 17] = it.u[1]; out[o + 18] = it.u[2];
    out[o + 19] = it.metamer; out[o + 20] = it.shoot; out[o + 21] = it.size; out[o + 22] = it.light;
  }
  return out;
}

/** The reverse, used by the main-thread assembly (buildLeafTier consumes LeafInstance objects). */
export function unpackLeaves(packed: Float32Array): LeafInstance[] {
  const n = Math.floor(packed.length / LEAF_STRIDE);
  const out: LeafInstance[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * LEAF_STRIDE;
    out[i] = {
      p: [packed[o]!, packed[o + 1]!, packed[o + 2]!],
      clump: [packed[o + 3]!, packed[o + 4]!, packed[o + 5]!],
      rank: packed[o + 6]!, turnRank: packed[o + 7]!, densityRank: packed[o + 8]!, birth: packed[o + 9]!,
      axis: [packed[o + 10]!, packed[o + 11]!, packed[o + 12]!],
      face: [packed[o + 13]!, packed[o + 14]!, packed[o + 15]!],
      u: [packed[o + 16]!, packed[o + 17]!, packed[o + 18]!],
      metamer: packed[o + 19]!, shoot: packed[o + 20]!, size: packed[o + 21]!, light: packed[o + 22]!,
    };
  }
  return out;
}

/** The complete pure data build. Replicates lab `sotmMesh` + `stampSotmLeaves` exactly so the
 *  game's real-size build is the same tree the user approved in the lab. */
export function buildTreeData(profile: TreeProfile, seed: number, years?: number): TreeData {
  const row = growTree(profile);
  const g = growTo(row, seed, years ?? row.years);
  const radii = pipeRadii(g.sk, row);
  const trunkR = radii.r[0] ?? 0.4;
  const cs = buildChains(g.sk, radii, Math.min(OAK_SC_TUBES_V1.tipSkipFrac * trunkR, row.tipRadiusM * 0.95));
  const st = g.stats;

  let levels = 1;
  for (let i = 0; i < cs.count; i++) if ((cs.level[i] ?? 0) + 1 > levels) levels = cs.level[i]! + 1;
  const stats: SCStats = {
    nodes: cs.count, steps: st.metamers, levels, twigs: 0,
    crownWidthM: st.wOverH * st.heightM, crownHeightM: st.heightM, widthOverHeight: st.wOverH,
    crownWidthP95M: st.wOverH * st.heightM, widthP95OverHeight: st.wOverH,
    splitHeightM: 0, widestY: st.widestRowFrac * st.heightM, topY: st.heightM,
    attractors: 0, killed: 0, ms: 0, topTaper: 0, baseTaper: 0, leaderLeanDeg: 0,
    leaders: st.limbCount, leaderRadii: [],
  };
  const sc: SCResult = {
    scaffold: new Uint8Array(cs.count), count: cs.count, pos: cs.pos, parent: cs.parent,
    radius: cs.radius, level: cs.level, carry: cs.carry, stats,
  };
  const wind: WindAxes = buildWindAxes(sc);
  const placed = placeLeaves(g.sk, g.radii, g.sf, row.leaf, seed, g.clusters);
  const leaves = packLeaves(placed.items);

  return {
    v: BUILD_VERSION,
    key: `${profileHash(profile)}|${seed}|${BUILD_VERSION}`,
    sc,
    o: { trunkRadiusM: trunkR, heightM: st.heightM },
    wind,
    leaves,
    leafCount: placed.items.length,
    meta: {
      years: st.years, heightM: st.heightM, metamers: st.metamers,
      tips: placed.tips, nodes: placed.nodes,
      eligibleShoots: placed.eligibleShoots, leafShoots: placed.leafShoots, maxPerShoot: placed.maxPerShoot,
      minLight: placed.minLight, meanLight: placed.meanLight, normalBend: row.leaf.normalBend ?? 0,
    },
  };
}

/** The ArrayBuffers/TypedArrays to hand to postMessage's transfer list. */
export function transferables(d: TreeData): ArrayBuffer[] {
  const ab = (a: ArrayBufferLike): ArrayBuffer => a as ArrayBuffer;
  return [
    ab(d.sc.scaffold.buffer), ab(d.sc.pos.buffer), ab(d.sc.parent.buffer), ab(d.sc.radius.buffer),
    ab(d.sc.level.buffer), ab((d.sc.carry ?? new Uint8Array(0)).buffer),
    ab(d.wind.nodeAxis.buffer), ab(d.wind.rest.buffer), ab(d.leaves.buffer),
  ];
}
