/* scatterMaterialTsl.ts - WebGPU twin of the scanned-rock material. Purpose:
 * every rock set keeps its own albedo/normal/ARM triple but all sets draw with ONE
 * shader: their materials share one node graph, and the three texture nodes are
 * pointed at a mesh's own pictures right before it is drawn (bindings belong to
 * the draw, so the picture last set is the one it keeps). The GLSL factory still
 * owns the uniform bags - this file only swaps the program.
 * Inputs: loadRockAssets() output; the shared bag U (inside the GLSL factory).
 * Outputs: the same ScatterMaterialSet shape, plus sync() for per-frame nodes,
 * bindPictures() for a mesh's draw and depthFor() - the colourless twin the sun's
 * shadow passes swap in.
 * Invariants: u* names and values come from createScatterMaterials(), so a
 * knob edit reaches both backends. Only the PICTURES may differ between sets: plain
 * uniforms reach the card once a frame. The rock program is generated from
 * scatter.{vert,frag}.glsl with the real or live defines, never retyped. The
 * depth twin uses a SHADOW_PASS variant: it keeps the dissolve but samples no
 * shadow map, because sampling the depth map being written is a WebGPU error.
 * How to change safely: re-shoot the rock plates after a .glsl or define edit. */
import * as THREE from 'three';
import { Fn, vec4 } from 'three/tsl';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { urlParam } from '../../core/urlQuery';
import * as REAL from '../../shaders/scatter.vert.glsl?tsl&variant=rock0';
import * as REAL_DEPTH from '../../shaders/scatter.vert.glsl?tsl&variant=rock0depth';
import * as LIVE from '../../shaders/scatter.vert.glsl?tsl&variant=rock0live';
import * as LIVE_DEPTH from '../../shaders/scatter.vert.glsl?tsl&variant=rock0livedepth';
import type { RockAssets } from './rockAssets';
import {
  createScatterMaterials, type ScatterMaterialSet
} from './scatterMaterial';
import { makeHeadTsl, type PairModule } from '../shared/nodeMaterialTsl';

/** What differs from set to set (scatterMaterial.ts ScatterUniforms). */
const PICTURES = ['uAlbedo', 'uNormalMap', 'uArm'] as const;

export interface ScatterTslSet extends ScatterMaterialSet {
  /** Rebind every module's uniform nodes after the systems wrote U this frame. */
  sync(): void;
  /** The colourless twin of every main material, for the sun's depth passes. */
  depthFor(main: THREE.Material): THREE.Material;
}

/** All a shadow needs of a stone: which pixels it has. */
const silhouette = (pair: PairModule): Node => Fn(() => {
  (pair.dissolve as (keep: unknown) => void)(pair.vKeep);
  return vec4(0, 0, 0, 1);
})();

/** Draw `mesh` with the pictures of its own rock set. */
export function bindPictures(mesh: THREE.Mesh): void {
  const pictures = (mesh.material as THREE.Material).userData.pictures as (() => void) | undefined;
  if (pictures) mesh.onBeforeRender = pictures;
}

export function createScatterMaterialsTsl(assets: RockAssets): ScatterTslSet {
  const base = createScatterMaterials(assets);
  const glsl = [...base.materials.entries()];
  const real = urlParam('real') === '1';
  const pair = (real ? REAL : LIVE) as unknown as PairModule;
  const depthPair = (real ? REAL_DEPTH : LIVE_DEPTH) as unknown as PairModule;
  const bag = glsl[0]![1].uniforms as never;
  const main = makeHeadTsl('scatter.rock.tsl', pair, bag, { side: THREE.FrontSide });
  // Same bag (so the dissolve follows the colour pass), different module: no
  // compare-sampler fetch while the shadow map is bound as a render target.
  const depth = makeHeadTsl('scatter.rock.depth.tsl', depthPair, bag,
    { side: THREE.FrontSide, fragOverride: silhouette(depthPair) });
  depth.material.colorWrite = false;
  const graph = main.material as unknown as MeshBasicNodeMaterial;
  const nodes = PICTURES.map((k) => [k, pair[k] as { value: unknown }] as const);
  for (const [asset, own] of glsl) {
    const m = new MeshBasicNodeMaterial({ side: THREE.FrontSide, fog: false });
    m.name = graph.name;
    m.vertexNode = graph.vertexNode;
    m.colorNode = graph.colorNode;
    const u = own.uniforms as Record<string, { value: unknown }>;
    Object.assign(m, { uniforms: u });
    Object.assign(m.userData, graph.userData, { pictures: () => { for (const [k, n] of nodes) n.value = u[k]!.value; } });
    base.materials.set(asset, m as unknown as THREE.ShaderMaterial);
    own.dispose(); // GLSL programs are never drawn here
  }
  return {
    ...base,
    sync() { main.sync(); depth.sync(); },
    depthFor: () => depth.material
  };
}
