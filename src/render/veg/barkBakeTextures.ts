/* barkBakeTextures.ts - the main-thread half of the L4 bark bake: ask the worker, then
 * wrap the bytes in the four DataTextures the HERO program already expects.
 * Purpose: `loadHeroAssets` hands back `bark: { color, normal, rough, ao }` built from
 *   ez-tree's 1 k oak JPEGs; the lab replaces those four with the baked set
 *   (lab/tree/main.ts) and nothing else changes - same uniforms, same tiling uniform,
 *   same shader.
 * Inputs: the `OakBarkBake` row and the renderer (only for anisotropy).
 * Outputs: four textures + `workerMs` (the bake, inside the worker) + `mainMs` (what
 *   the main thread spent: the structured-clone receive and the texture objects; the
 *   GPU upload itself happens on the first frame that draws the trunk).
 * Invariants: one worker, one message, terminated on the way out - the bake runs once
 *   per lab load, never per frame. Albedo is sRGB; normal/rough/AO are raw bytes.
 * How to change safely: mipmaps and RepeatWrapping are what let a 14 m trunk read at
 *   30 m without aliasing - keep both. Do not call this from game code. */
import * as THREE from 'three';
import { askBake, bakeMap } from './bakeTextures';
import type { OakBarkBake } from '../../config/barkOak';

export interface BakedBark {
  color: THREE.Texture;
  normal: THREE.Texture;
  rough: THREE.Texture;
  ao: THREE.Texture;
  workerMs: number;
  mainMs: number;
}

interface BakePayload {
  workerMs: number;
  size: number;
  albedo: ArrayBuffer;
  normal: ArrayBuffer;
  rough: ArrayBuffer;
  ao: ArrayBuffer;
}

/* The request and the texture wrapping are shared with the SC atlas bake - see bakeTextures.ts. */
function requestBake(row: OakBarkBake): Promise<BakePayload> {
  return askBake<BakePayload>(
    () => new Worker(new URL('./barkBake.worker.ts', import.meta.url), { type: 'module' }),
    'bark:bake', row, 'bark bake');
}

export async function bakeOakBark(row: OakBarkBake, renderer: THREE.WebGLRenderer): Promise<BakedBark> {
  const p = await requestBake(row);
  const t1 = performance.now();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const out: BakedBark = {
    color: bakeMap(p.albedo, p.size, p.size, true, aniso, THREE.RepeatWrapping),
    normal: bakeMap(p.normal, p.size, p.size, false, aniso, THREE.RepeatWrapping),
    rough: bakeMap(p.rough, p.size, p.size, false, aniso, THREE.RepeatWrapping),
    ao: bakeMap(p.ao, p.size, p.size, false, aniso, THREE.RepeatWrapping),
    workerMs: p.workerMs,
    mainMs: performance.now() - t1
  };
  // The two numbers the step reports: the bake belongs to the worker, the rest to us.
  console.log(`[oak1] bark bake: worker ${out.workerMs.toFixed(0)} ms, main ${out.mainMs.toFixed(1)} ms (${p.size}^2)`);
  return out;
}
