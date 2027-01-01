/* scatterMaterialTsl.ts - WebGPU twin of the scanned-rock material. Purpose:
 * every rock set keeps its own albedo/normal/ARM triple, so each set gets its
 * OWN generated module instance (a TSL uniform node belongs to one module and
 * cannot hold six different textures at once). The GLSL factory still owns the
 * uniform bags - this file only swaps the program.
 * Inputs: loadRockAssets() output; the shared bag U (inside the GLSL factory).
 * Outputs: the same ScatterMaterialSet shape, plus sync() for per-frame nodes and
 * depthFor() - the colourless twin the sun's shadow passes swap in.
 * Invariants: u* names and values come from createScatterMaterials(), so a
 * knob edit reaches both backends. The rock program is generated from
 * scatter.{vert,frag}.glsl with the real or live defines, never retyped. The
 * depth twin uses a SHADOW_PASS variant: it keeps the dissolve but samples no
 * shadow map, because sampling the depth map being written is a WebGPU error.
 * How to change safely: re-shoot the rock plates after a .glsl or define edit. */
import * as THREE from 'three';
import { Fn, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { urlParam } from '../../core/urlQuery';
import * as R0 from '../../shaders/scatter.vert.glsl?tsl&variant=rock0';
import * as D0 from '../../shaders/scatter.vert.glsl?tsl&variant=rock0depth';
import * as R1 from '../../shaders/scatter.vert.glsl?tsl&variant=rock1';
import * as D1 from '../../shaders/scatter.vert.glsl?tsl&variant=rock1depth';
import * as R2 from '../../shaders/scatter.vert.glsl?tsl&variant=rock2';
import * as D2 from '../../shaders/scatter.vert.glsl?tsl&variant=rock2depth';
import * as R3 from '../../shaders/scatter.vert.glsl?tsl&variant=rock3';
import * as D3 from '../../shaders/scatter.vert.glsl?tsl&variant=rock3depth';
import * as R4 from '../../shaders/scatter.vert.glsl?tsl&variant=rock4';
import * as D4 from '../../shaders/scatter.vert.glsl?tsl&variant=rock4depth';
import * as R5 from '../../shaders/scatter.vert.glsl?tsl&variant=rock5';
import * as D5 from '../../shaders/scatter.vert.glsl?tsl&variant=rock5depth';
import * as L0 from '../../shaders/scatter.vert.glsl?tsl&variant=rock0live';
import * as DL0 from '../../shaders/scatter.vert.glsl?tsl&variant=rock0livedepth';
import * as L1 from '../../shaders/scatter.vert.glsl?tsl&variant=rock1live';
import * as DL1 from '../../shaders/scatter.vert.glsl?tsl&variant=rock1livedepth';
import * as L2 from '../../shaders/scatter.vert.glsl?tsl&variant=rock2live';
import * as DL2 from '../../shaders/scatter.vert.glsl?tsl&variant=rock2livedepth';
import * as L3 from '../../shaders/scatter.vert.glsl?tsl&variant=rock3live';
import * as DL3 from '../../shaders/scatter.vert.glsl?tsl&variant=rock3livedepth';
import * as L4 from '../../shaders/scatter.vert.glsl?tsl&variant=rock4live';
import * as DL4 from '../../shaders/scatter.vert.glsl?tsl&variant=rock4livedepth';
import * as L5 from '../../shaders/scatter.vert.glsl?tsl&variant=rock5live';
import * as DL5 from '../../shaders/scatter.vert.glsl?tsl&variant=rock5livedepth';
import type { RockAssets } from './rockAssets';
import {
  createScatterMaterials, type ScatterMaterialSet
} from './scatterMaterial';
import { makeHeadTsl, type HeadTslMaterial, type PairModule } from '../shared/nodeMaterialTsl';

const REAL = [R0, R1, R2, R3, R4, R5] as unknown as PairModule[];
const LIVE = [L0, L1, L2, L3, L4, L5] as unknown as PairModule[];
const REAL_DEPTH = [D0, D1, D2, D3, D4, D5] as unknown as PairModule[];
const LIVE_DEPTH = [DL0, DL1, DL2, DL3, DL4, DL5] as unknown as PairModule[];

export interface ScatterTslSet extends ScatterMaterialSet {
  /** Rebind every module's uniform nodes after the systems wrote U this frame. */
  sync(): void;
  /** The colourless twin for one main material, for the sun's depth passes. */
  depthFor(main: THREE.Material): THREE.Material;
}

/** All a shadow needs of a stone: which pixels it has. */
const silhouette = (pair: PairModule): Node => Fn(() => {
  (pair.dissolve as (keep: unknown) => void)(pair.vKeep);
  return vec4(0, 0, 0, 1);
})();

/** One module per texture set; the module list has headroom over the six sets
 * the bake manifest ships, so adding a set needs no generator change. */
export function createScatterMaterialsTsl(assets: RockAssets): ScatterTslSet {
  const base = createScatterMaterials(assets);
  const glsl = [...base.materials.values()];
  const real = urlParam('real') === '1';
  const modules = real ? REAL : LIVE;
  const depthModules = real ? REAL_DEPTH : LIVE_DEPTH;
  const made: HeadTslMaterial[] = [];
  const depthOf = new Map<THREE.Material, THREE.Material>();
  let i = 0;
  for (const [asset, material] of base.materials) {
    if (i >= modules.length) break;
    const pair = modules[i]!;
    const depthPair = depthModules[i]!;
    i++;
    const m = makeHeadTsl('scatter.rock.tsl', pair, material.uniforms as never,
      { side: THREE.FrontSide });
    made.push(m);
    base.materials.set(asset, m.material);
    // Same bag (so the dissolve follows the colour pass), different module: no
    // compare-sampler fetch while the shadow map is bound as a render target.
    const d = makeHeadTsl('scatter.rock.depth.tsl', depthPair, material.uniforms as never,
      { side: THREE.FrontSide, fragOverride: silhouette(depthPair) });
    d.material.colorWrite = false;
    made.push(d);
    depthOf.set(m.material, d.material);
  }
  for (const g of glsl) g.dispose(); // GLSL programs are never drawn here
  return {
    ...base,
    sync() { for (const m of made) m.sync(); },
    depthFor(main: THREE.Material): THREE.Material {
      return depthOf.get(main) ?? main;
    }
  };
}
