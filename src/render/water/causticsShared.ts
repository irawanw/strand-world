/* causticsShared.ts - the backend-neutral data and CPU orchestration of the
 * seabed caustic splat. Both the WebGL RawShaderMaterial pass (caustics.ts) and
 * the WebGPU node pass (causticsTsl.ts) mirror the same ultra-water source, so
 * the slice table, target formats, parity registration and clear/draw loop live
 * here once - a change to depths, cells, margins or the night latch reaches
 * both backends together and cannot drift into a parity failure.
 * Inputs: the two backends' targets/scenes and the sun-lit flag. Outputs: the
 * shared uniform bag plus one clear-and-draw of both targets.
 * Invariants: the deep target owns two slices in ONE scene, so additive One/One
 * accumulates without an intermediate clear. How to change safely: keep this
 * table in step with shaders/lib/caustics.glsl (texels per metre, three depths). */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { registerSeaTarget } from './seaParity';
import { CASCADE_LENGTHS } from '../../third_party/ultra-water/OceanSim';
import type { SeaCausticsUniforms } from './caustics';

type RT = THREE.WebGLRenderTarget | THREE.RenderTarget;

/** The 12 m cascade: shortest one whose slopes still resolve a caustic cell. */
export const TILE_M = CASCADE_LENGTHS[2]!;
export const TARGETS = [
  { res: 512, format: THREE.RedFormat },
  { res: 256, format: THREE.RGFormat }
] as const;
/** Per slice: target + channel, grid cells per tile, margin of cells past the
 * tile edge that covers the largest refraction landing offset. */
export const SLICES = [
  { depth: 1.5, target: 0, channel: 0, cells: 128, margin: 6 },
  { depth: 4, target: 1, channel: 0, cells: 64, margin: 7 },
  { depth: 10, target: 1, channel: 1, cells: 32, margin: 8 }
] as const;

/** Bind the two samplers once and expose both targets to the parity harness. */
export function causticsUniforms(targets: RT[]): SeaCausticsUniforms {
  registerSeaTarget('causticsNear', targets[0]!);
  registerSeaTarget('causticsDeep', targets[1]!);
  return {
    uCaustics: { value: targets[0]!.texture },
    uCausticsDeep: { value: targets[1]!.texture }
  };
}

/** One watertight splat mesh per slice, spanning cells + 2*margin so wrap-around
 *  offsets land outside the tile without drawing a 3x3 grid. */
export function addCausticsMesh(
  store: { scenes: THREE.Object3D[]; geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
  target: number, cells: number, margin: number, mat: THREE.Material
): void {
  const span = cells + 2 * margin;
  const geo = new THREE.PlaneGeometry(span, span, span, span);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  store.scenes[target]!.add(mesh);
  store.geometries.push(geo);
  store.materials.push(mat);
}

/** Clear both targets to black (lit) or white (night/off) and, when lit, splat
 *  the slices. Hidden scenes still get their clear so the mip chain is rebuilt
 *  and the bed's multiplier stays 1.0 at every lod. */
export function drawCausticsTargets(
  r: THREE.WebGLRenderer | WebGPURenderer, targets: RT[], scenes: THREE.Object3D[],
  camera: THREE.Camera, lit: boolean
): void {
  r.setClearColor(lit ? 0x000000 : 0xffffff, 1);
  for (const [i, rt] of targets.entries()) {
    const scene = scenes[i]!;
    scene.name = 'caustics'; // PT.9a: GPU timer label
    scene.visible = lit;
    r.setRenderTarget(rt as never);
    r.clear(true, false, false);
    // Hidden still renders: render() rebuilds the mips of the clear, which is
    // what keeps the multiplier 1 at every lod when the sun is down.
    r.render(scene as never, camera);
  }
}
