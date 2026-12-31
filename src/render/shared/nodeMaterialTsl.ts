/* nodeMaterialTsl.ts - turn a generated GLSL stage pair into a NodeMaterial.
 * Purpose: every WebGPU port (near heads, rocks, bushes, trees) wraps a pair of
 * generated main() functions the same way and feeds its uniform nodes from the
 * GLSL material's own bag. One implementation keeps all of them identical.
 * Inputs: a generated pair module, the uniform bag, and material flags.
 * Outputs: material (cast to ShaderMaterial so existing systems need no type
 *   changes) plus sync(), called after the systems write uniforms.
 * Invariants: no flower/rock maths lives here - mainVert/mainFrag are generated
 * from the .glsl sources at build time.
 * How to change safely: keep material flags in step with the GLSL factory. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { Fn, cameraProjectionMatrix, cameraViewMatrix, vec4 } from 'three/tsl';
import { reliefDyTsl } from '../tsl/groundReliefTsl';
import { bindable } from './tslUniformValue';

export type Bag = Record<string, { value: unknown }>;
export type PairModule = Record<string, unknown>;

/** R6d: stand variants own their node sets, so ONE sync per variant per frame suffices.
 *  Registered by the stand material converter; called from sotmOakSystem.update(). */
const standSyncs = new Map<object, { sync: () => void; bag: Bag }>();
export function registerStandSync(pair: object, sync: () => void, bag: Bag): void {
  const prev = standSyncs.get(pair);
  if (prev && prev.bag !== bag) throw new Error('[R6d] two bags on one stand variant - cross-talk');
  if (!prev) standSyncs.set(pair, { sync, bag });
}
export function syncStandVariants(): void {
  for (const e of standSyncs.values()) e.sync();
}

/** Per-draw bag sync: generated TSL uniform nodes are per-variant singletons. */
export function bindTslSync(mesh: THREE.Object3D, material: THREE.Material | THREE.Material[]): void {
  const mats = Array.isArray(material) ? material : [material];
  const syncs = mats.map((m) => (m.userData as Record<string, unknown>).tslSync)
    .filter((f): f is () => void => typeof f === 'function');
  if (!syncs.length) return;
  mesh.onBeforeRender = () => { for (const f of syncs) f(); };
}

export interface HeadTslMaterial {
  material: THREE.ShaderMaterial;
  u: Bag;
  sync(): void;
}

/** Build a material whose two stages are the generated GLSL main() functions. */
export function makeHeadTsl(
  name: string,
  pair: PairModule,
  bag: Bag,
  opts: { alphaToCoverage?: boolean; side?: THREE.Side; fragOverride?: Node; groundRelief?: boolean } = {}
): HeadTslMaterial {
  const sync = (): void => {
    for (const [key, node] of Object.entries(pair)) {
      const src = bag[key];
      if (!src || !node || typeof node !== 'object') continue;
      const n = node as { value?: unknown };
      if ('value' in n && src.value !== undefined) n.value = bindable(src.value);
    }
  };
  sync();
  const mat = new MeshBasicNodeMaterial({ side: opts.side ?? THREE.DoubleSide, fog: false });
  mat.name = name;
  mat.alphaToCoverage = opts.alphaToCoverage === true;
  // Fn() establishes the TSL stack the generated stage functions need. The
  // generated property nodes hold the GLSL clip/colour outputs for us to read.
  mat.vertexNode = Fn(() => {
    (pair.mainVert as () => void)();
    if (!opts.groundRelief) return pair.gl_Position;
    // User 12-28: a forb-block instance (aXZ, aBase.x = ground y) rides the SAME
    // near-ground relief as the terrain and grass; world +y dy is linear in clip.
    const xz = pair.aXZ as Node<'vec2'>, y = (pair.aBase as Node<'vec4'>).x;
    const lift = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(0, reliefDyTsl(xz, y), 0, 0));
    return (pair.gl_Position as Node<'vec4'>).add(lift);
  })() as never;
  mat.colorNode = (opts.fragOverride ?? Fn(() => {
    (pair.mainFrag as () => void)();
    return pair.gl_FragColor;
  })()) as never;
  // Systems write through .uniforms; keep the same bag on the material.
  (mat as unknown as { uniforms: Bag }).uniforms = bag;
  const udNode = mat.userData as Record<string, unknown>;
  udNode.tslNodes = pair;
  udNode.tslSync = sync;
  return { material: mat as unknown as THREE.ShaderMaterial, u: bag, sync };
}
