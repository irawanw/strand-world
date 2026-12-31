/* scBarkAtlasTextures.ts - the main-thread half of the SC tree's bark bake (OAK2-SC2b).
 * Purpose: ask the worker for one tree's atlas, wrap the four buffers in the DataTextures the hero
 *   tree program already fetches, and hand back the numbers the step reports (bake ms, atlas MB).
 * Inputs: the grown skeleton, the layout from scBarkAtlas.ts, the tree height and the bark row, plus
 *   the renderer (only for anisotropy).
 * Outputs: four textures + the atlas (the mesh needs `nodeUv` from it) + the timings.
 * Invariants: ClampToEdge on both axes - this is an ATLAS, every chain has its own rectangle and
 *   nothing tiles; that is the whole point of SC2b after L4's tiled JPEG. Mipmaps stay on so the
 *   twigs do not sparkle at 30 m, and the padding between rectangles is what keeps them from
 *   bleeding into each other at the lowest level.
 * How to change safely: the albedo is sRGB, the other three are raw bytes; the tile uniform must go
 *   to 1 whenever these are on the material, because the uv is already in atlas space. */
import * as THREE from 'three';
import { askBake, bakeMap } from './bakeTextures';
import type { OakBarkSc } from '../../config/oakBark';
import type { SCBarkAtlas } from './scBarkAtlas';
import type { SCBakeSource } from './scBarkPattern';
import type { SCResult } from './spaceColonize';

export interface SCBakedAtlas {
  color: THREE.Texture;
  normal: THREE.Texture;
  rough: THREE.Texture;
  ao: THREE.Texture;
  atlas: SCBarkAtlas;
  /** the bake, measured inside the worker */
  workerMs: number;
  /** texels that got a pattern, and the MB the four maps cost in VRAM */
  texels: number;
  mapMB: number;
}

interface BakeReply {
  albedo: ArrayBuffer;
  normal: ArrayBuffer;
  rough: ArrayBuffer;
  ao: ArrayBuffer;
  w: number;
  h: number;
  px: number;
  ms: number;
}

/** Bake this tree's bark and give back the four maps. */
export async function bakeSCBark(res: SCResult, atlas: SCBarkAtlas, heightM: number, row: OakBarkSc, renderer: THREE.WebGLRenderer): Promise<SCBakedAtlas> {
  const src: SCBakeSource = { count: res.count, pos: res.pos, parent: res.parent, radius: res.radius };
  const req = {
    row,
    heightM,
    src,
    atlas: { w: atlas.w, h: atlas.h, plain: atlas.plain, chains: atlas.chains, patterned: atlas.patterned }
  };
  const reply = await askBake<BakeReply>(
    () => new Worker(new URL('./scBarkAtlas.worker.ts', import.meta.url), { type: 'module' }),
    'bark:scAtlas', req, 'sc bark bake');
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const out: SCBakedAtlas = {
    color: bakeMap(reply.albedo, reply.w, reply.h, true, aniso, THREE.ClampToEdgeWrapping),
    normal: bakeMap(reply.normal, reply.w, reply.h, false, aniso, THREE.ClampToEdgeWrapping),
    rough: bakeMap(reply.rough, reply.w, reply.h, false, aniso, THREE.ClampToEdgeWrapping),
    ao: bakeMap(reply.ao, reply.w, reply.h, false, aniso, THREE.ClampToEdgeWrapping),
    atlas,
    workerMs: reply.ms,
    texels: reply.px,
    mapMB: (4 * reply.w * reply.h * 4) / 1048576
  };
  console.log(`[oak2] sc bark atlas: bake ${reply.ms.toFixed(0)} ms in the worker, ${atlas.patterned} chain rectangles + ${atlas.plainChains} plain, ${reply.w}x${reply.h} px at ${atlas.pxPerM} px/m, ${out.mapMB.toFixed(1)} MB of maps`);
  return out;
}
