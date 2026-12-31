/* nearHeadMaterialsTsl.ts - WebGPU twins of the five real-geometry flower head
 * materials. Purpose: the near heads must wear the SAME shape/paint uniforms as
 * the WebGL draws; the bag is taken from the existing GLSL factories, and each
 * pair's mainVert/mainFrag comes straight from the .glsl sources.
 * Inputs: the forb field's uniform bag (shared by reference).
 * Outputs: five HeadTslMaterial objects (material + per-frame sync).
 * Invariants: one pair module per species; no flower maths is retyped here.
 * How to change safely: edit the .glsl and re-run the paired flower plate. */
import type * as THREE from 'three';
import * as PAIR0 from '../../shaders/forbHead.vert.glsl?tsl&variant=pair';
import * as PAIR1 from '../../shaders/forbCaps.vert.glsl?tsl&variant=pair';
import * as PAIR2 from '../../shaders/forbHeadDandelion.vert.glsl?tsl&variant=pair';
import * as PAIR3 from '../../shaders/forbHeadYarrow.vert.glsl?tsl&variant=pair';
import * as PAIR4 from '../../shaders/forbHeadPoppy.vert.glsl?tsl&variant=pair';
import {
  createNearHeadCapsMaterial, createNearHeadDandelionMaterial, createNearHeadMaterial
} from './nearHeadMaterial';
import { createNearHeadYarrowMaterial } from './nearHeadYarrowMaterial';
import { createNearHeadPoppyMaterial } from './nearHeadPoppyMaterial';
import { makeHeadTsl, type Bag, type HeadTslMaterial, type PairModule } from './nearHeadTslCommon';

/** The GLSL factories own the complete uniform set; reuse it verbatim. */
function bagOf(m: THREE.ShaderMaterial): Bag {
  return m.uniforms as unknown as Bag;
}

function make(
  name: string,
  pair: PairModule,
  source: THREE.ShaderMaterial,
  alphaToCoverage = false
): HeadTslMaterial {
  source.dispose();
  return makeHeadTsl(name, pair, bagOf(source), { alphaToCoverage, groundRelief: true });
}

/** The oxeye daisy's ray-and-disc head (alpha-to-coverage petal tips). */
export function createDaisyTsl(forbU: Record<string, THREE.IUniform>): HeadTslMaterial {
  return make('forbHeadNear.tsl', PAIR0 as unknown as PairModule,
    createNearHeadMaterial(forbU), true);
}

/** The disc floret caps ride their own instanced mesh. */
export function createCapsTsl(forbU: Record<string, THREE.IUniform>): HeadTslMaterial {
  return make('forbHeadCaps.tsl', PAIR1 as unknown as PairModule,
    createNearHeadCapsMaterial(forbU));
}

/** The dandelion's strap pompom, bracts and threads. */
export function createDandelionTsl(forbU: Record<string, THREE.IUniform>): HeadTslMaterial {
  return make('forbHeadDandelionNear.tsl', PAIR2 as unknown as PairModule,
    createNearHeadDandelionMaterial(forbU), true);
}

/** The yarrow's cluster of floret cards. */
export function createYarrowTsl(forbU: Record<string, THREE.IUniform>): HeadTslMaterial {
  return make('forbHeadYarrowNear.tsl', PAIR3 as unknown as PairModule,
    createNearHeadYarrowMaterial(forbU));
}

/** The poppy's bowl, stamens, ovary and bud. */
export function createPoppyTsl(forbU: Record<string, THREE.IUniform>): HeadTslMaterial {
  return make('forbHeadPoppyNear.tsl', PAIR4 as unknown as PairModule,
    createNearHeadPoppyMaterial(forbU));
}
