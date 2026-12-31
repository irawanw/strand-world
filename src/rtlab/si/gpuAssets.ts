// gpuAssets.ts - M6c: scene-derived GPU assets - atlas, impostor records, CWBVH/wood buffers and
// the Morton leaf-rank texture. Built once at load; returned as one object.

import { createAtlases, loadAtlases } from './atlas';
import { bakeForestAtlases } from './bakeAtlases';
import { packImpRecords } from './impRecords';
import { buildGpuBuffers } from './gpuBuffers';
import { buildLeafRank, logLeafRankCheck } from './leafRank';
import type { FrameState } from './frameState';

export interface AssetCtx {
  device: GPUDevice;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  mipSrc: string;
  atlasDir: string;
  pack: import('./mtree').MtreePack;
  accel: ReturnType<typeof import('./accel').buildAccel>;
  raster: boolean; hero: number; woodForce: number;
  renderW: number; renderH: number; treeCount: number;
  /** MS2F: mesh-slot count S = 4*K (defaults to treeCount at K=1). */
  slotCount: number;
  leafHalve: number; lamDist: boolean; lodBias: number;
  state: FrameState;
  result: Record<string, unknown>;
  /** X8 step 2: bake our .mtree into the runtime atlas layers at boot instead of fetching
   *  the 204 MB PNG set. Only the SI forest page / lab opts in. */
  bake?: { bakeSrc: string; variant: number };
  /** lab-only: the baked tree is one shape shared by all four SI slots. */
  sharedAtlas?: boolean;
}

export async function buildGpuAssets(o: AssetCtx) {
  const { device: d, makeBuffer: mk, mipSrc, atlasDir, pack, accel: A,
    raster: RASTER, hero: HERO, woodForce: WOOD_LOD_FORCE,
    renderW: RW, renderH: RH, treeCount: NT, slotCount: SLOTN,
    leafHalve: LEAF_HALVE, lamDist: LAM_DIST_TREE, lodBias: LOD_BIAS,
    state, result, bake, sharedAtlas } = o;
  const cfg = { atlas: atlasDir };
  // P4: load the four baked atlases as a 4-layer texture array (P3 bake, --dump-atlas format).
  // R3j: atlas load + mip chain now lives in atlas.ts.
  let atlases;
  if (bake) {
    atlases = createAtlases(d);
    const info = await bakeForestAtlases({ device: d, pack, variant: bake.variant,
      bakeSrc: bake.bakeSrc, mipSrc, atlases });
    result.bake = info;
    console.log('[SI] boot bake ms', Math.round(info.bakeMs + info.mipMs));
  } else {
    atlases = await loadAtlases(d, mipSrc, cfg.atlas, sharedAtlas === true);
  }
  const { albedo: atlasAlbedo, nd: atlasND, vis: atlasVis } = atlases;
  const samp = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  // S2: the impostor/plant uniform records are packed in impRecords.ts.
  const rec = packImpRecords({ trees: pack.trees, treeOffsets: A.treeOffsets,
    raster: RASTER, hero: HERO, meshTrees: A.meshTrees });
  const bImps = mk(new Uint8Array(rec.albedoBytes), GPUBufferUsage.UNIFORM);
  const bPlants = mk(new Uint8Array(rec.plantBytes), GPUBufferUsage.UNIFORM);
  console.log('[SI] stage const bAcc = d.createBuff');
  // S2: CWBVH encode, cached wood LOD, ordered triangle buffers and raster rows in gpuBuffers.ts.
  const gb = await buildGpuBuffers({ device: d, makeBuffer: mk, accel: A, pack,
    raster: RASTER, rasterHeroForce: WOOD_LOD_FORCE, width: RW, height: RH,
    treeCount: NT, slotCount: SLOTN, result });
  const { gNodeData, tlasCw, woodLod, origVertCount, extT, bAcc, bNodes, bBoxes, bVerts, bIdx,
    bVisMeta, bWoodLodX, slotData } = gb;
  const woodNG0 = Math.max(1, woodLod?.groups.length ?? 1);
  state.woodX = new Float32Array(SLOTN * woodNG0);
  const woodX = state.woodX, woodSel = state.woodSel, woodNG = woodNG0;
  const WOOD_LOD_ON = RASTER;
  // S2: the Morton leaf-rank texture and its config buffers come from leafRank.ts.
  const leaf = buildLeafRank({ device: d, boxes: A.boxes, instances: A.instances,
    trees: pack.trees, treeOffsets: A.treeOffsets, meshes: pack.meshes,
    leafHalve: LEAF_HALVE, lamDist: LAM_DIST_TREE, lodBias: LOD_BIAS });
  const { rankTex, bLeafCfgU, bLeafCfgF, leafMeshM1, leafCentre, nRows, rankTexW, rankTexH, rankData } =
    { ...leaf, leafMeshM1: leaf.leafMesh };
  // M1b debug check now lives in leafRank.ts.
  await logLeafRankCheck(d, leaf, A.instances, leaf.leafMesh, leaf.nRows);
  return { atlasAlbedo, atlasND, atlasVis, samp, rec, bImps, bPlants, gb,
    gNodeData, tlasCw, woodLod, origVertCount, extT, bAcc, bNodes, bBoxes, bVerts, bIdx,
    bVisMeta, bWoodLodX, slotData, woodNG0, woodX, woodSel, woodNG, WOOD_LOD_ON,
    leaf, rankTex, bLeafCfgU, bLeafCfgF, leafMeshM1, leafCentre, nRows, rankTexW, rankTexH, rankData };
}
