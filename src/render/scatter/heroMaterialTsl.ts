/* heroMaterialTsl.ts - WebGPU twin of the hero/SOTM oak colour material.
 * Purpose: tree.vert/frag.glsl stays the single source of truth; this file only
 * swaps the GLSL program for the generated TSL pair and rebinds the GLSL bag
 * before each draw (the rock port's pattern). Input: the two GLSL tree materials
 * from sotmOakSystem (tree0 = bark + near leaves, tree1 = volume leaves).
 * Output: replacement materials in the same order. Invariants: `uniforms` is the
 * SAME bag, so every game/lab knob reaches both backends; no shading maths here.
 * How to change safely: re-shoot the WebGL|WebGPU tree pair after a .glsl edit. */
import * as THREE from 'three';
import * as T0 from '../../shaders/tree.vert.glsl?tsl&variant=tree0';
import * as T1 from '../../shaders/tree.vert.glsl?tsl&variant=tree1';
// HQ2: settled Q1 hero crowns use the OPAQUE_LEAF twin - the SAME generated maths
// with every discard compiled out, so the GPU can keep early-Z. The fading/original
// paths keep T0/T1 (discard intact). All four are generated from tree.{vert,frag}.glsl.
import * as T0O from '../../shaders/tree.vert.glsl?tsl&variant=tree0_opaque';
import * as T1O from '../../shaders/tree.vert.glsl?tsl&variant=tree1_opaque';
// R6d: the stand has its OWN generated modules (and therefore its own uniform nodes). The hero
// keeps tree0/tree0_opaque; stand bags only ever reach the stand variants, so no cross-talk.
import * as S0 from '../../shaders/tree.vert.glsl?tsl&variant=tree0_stand_dissolve';
import * as S1 from '../../shaders/tree.vert.glsl?tsl&variant=tree1_stand_dissolve';
import * as S0F from '../../shaders/tree.vert.glsl?tsl&variant=tree0_stand_far_dissolve';
import * as S1F from '../../shaders/tree.vert.glsl?tsl&variant=tree1_stand_far_dissolve';
import * as S0O from '../../shaders/tree.vert.glsl?tsl&variant=tree0_stand_opaque';
import * as S1O from '../../shaders/tree.vert.glsl?tsl&variant=tree1_stand_opaque';
import { Discard, Fn, If, float, mix, step, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { makeHeadTsl, registerStandSync, type Bag, type PairModule } from '../shared/nodeMaterialTsl';

/** X7: a shadow caster's fragment is ONLY the dissolve + alpha cutout. The colour
 *  fragment's `leafShapeClip` uses `distance(cameraPosition, vWorld)` - in the sun's
 *  shadow pass that is the ORTHO SUN CAMERA hundreds of metres away, so every leaf
 *  was clipped and only twigs/wood cast. WebGL casters use shadowDepth.frag.glsl,
 *  which has no distance clips; this is its TSL twin. The vertex is still the
 *  main one (bit-identical placement); only the fragment's role changes. */
function castFragment(pair: PairModule): Node {
  const vKeep = pair.vKeep as Node<'float'>;
  const vLeaf = pair.vLeaf as Node<'float'>;
  const vUv = pair.vUv as Node<'vec2'>;
  const uLeaf = pair.uLeaf as unknown as { sample(uv: Node<'vec2'>): { a: Node<'float'> } };
  const dissolve = pair.dissolve as (k: Node<'float'>) => void;
  const cutout = pair.cutoutThreshold as (tex: unknown, uv: Node<'vec2'>, base: Node<'float'>) => Node<'float'>;
  return Fn(() => {
    dissolve(vKeep); // X1: signed keep fades the shadow with the crown
    const cover = mix(float(1), uLeaf.sample(vUv).a, step(float(0.5), vLeaf));
    If(cover.lessThan(cutout(uLeaf, vUv, float(0.5))), () => { Discard(); });
    return vec4(1);
  })();
}
import { depthMaterialFor } from '../shadow/shadowCasters';

/** Converted main material -> its depth twin (the rock port's depthFor pattern). */
const depthOf = new Map<THREE.Material, THREE.Material>();

export function treeDepthFor(main: THREE.Material): THREE.Material {
  return depthOf.get(main) ?? main;
}

/** HQ5: register the lab stand's shadow casters once, after its meshes exist. Wood from
 *  every bucket, leaves from ONE level coarser (the L1 rounded crown) for the hero ring. */
export function registerStandCasters(meshes: THREE.Mesh[], wg: boolean, depthFrag: string,
  register: (c: { provider: () => Iterable<THREE.Mesh>; depthFor: (m: THREE.Material) => THREE.Material; cascades: number }) => void,
  allCascades: number): void {
  const cache = new Map<THREE.Material, THREE.ShaderMaterial>();
  const depthFor = (m: THREE.Material): THREE.Material => wg ? treeDepthFor(m)
    : depthMaterialFor(m as THREE.ShaderMaterial, cache, depthFrag, {});
  // X7: EVERY bucket casts leaves - not just the L1 set. Before this, trees in the
  // 10 m hero ring and in L2/L3 cast wood only, and the X1 fading clones were not
  // registered at all. A crown casts the tier it is drawn in; its dissolve is
  // carried by vKeep, so the shadow fades with the crown it belongs to.
  for (const list of [meshes.filter((m) => m.geometry.name.includes('_wood')),
    meshes.filter((m) => m.geometry.name.includes('_crown'))])
    register({ provider: () => list, depthFor, cascades: allCascades });
}

export function tslHeroMaterials(
  tree: THREE.ShaderMaterial, leaf: THREE.ShaderMaterial
): [THREE.ShaderMaterial, THREE.ShaderMaterial] {
  return [tree, leaf].map((src) => tslTreeMaterial(src)) as [THREE.ShaderMaterial, THREE.ShaderMaterial];
}

/** Convert ONE tree material; Q1's hero-quality stand clone needs the same generated pair.
 *  `opaque` selects the OPAQUE_LEAF twin (no discard) for a SETTLED crown only - never for
 *  a tree that can fade, or the dissolve would stop running and pop. */
export function tslTreeMaterial(src: THREE.ShaderMaterial, opaque = false,
  stand = false, rolePair?: PairModule): THREE.ShaderMaterial {
  const volume = Object.prototype.hasOwnProperty.call(src.defines ?? {}, 'LEAF_INSTANCED');
  const pair = rolePair ?? (stand ? (opaque ? (volume ? S1O : S0O) : (volume ? S1 : S0))
    : opaque ? (volume ? T1O : T0O) : (volume ? T1 : T0));
  const tag = stand ? 'tree.stand' : 'tree.hero';
  const name = `${tag}.${volume ? 'volume' : 'hero'}${opaque ? '.opaque' : ''}.tsl`;
  const m = makeHeadTsl(name, pair as unknown as PairModule, src.uniforms as never,
    { side: THREE.DoubleSide });
  // HQ5: one depth twin per converted material, sharing the exact uniform bag and the
  // SAME generated vertex node, so its vertices land bit-identically in the shadow map.
  // The only difference: the ground mark (aPart > 1.5) is a painted contact disc, not
  // geometry - clip it in the depth pass or it throws a solid ellipse beside the dapple.
  const depthPair: PairModule = { ...(pair as unknown as PairModule) };
  const mainVert = depthPair.mainVert as () => void;
  depthPair.mainVert = () => {
    mainVert();
    const part = depthPair.aPart as { greaterThan(v: number): unknown };
    const pos = depthPair.gl_Position as { assign(v: unknown): void };
    If(part.greaterThan(1.5) as never, () => { pos.assign(vec4(0, 0, 2, 1)); });
  };
  const depth = makeHeadTsl(`${name}.depth`, depthPair, src.uniforms as never,
    { side: THREE.DoubleSide, fragOverride: castFragment(pair) });
  depth.material.colorWrite = false;
  // WebGPU never calls material.onBeforeRender; stand variants are synced once per frame
  // from sotmOakSystem.update(), and the hero's uniform nodes are static by design.
  m.material.userData.standRole = src.userData.standRole; // dissolve twins need the same role
  if (stand) registerStandSync(pair, m.sync, src.uniforms as Bag);
  depthOf.set(m.material, depth.material);
  src.dispose(); // GLSL programs are never drawn on this backend
  return m.material;
}

/** R6d: dissolve twin - same generated geometry, aBirth carries the signed LOD keep. */
export function tslTreeDissolveMaterial(src: THREE.ShaderMaterial, scale: number,
  density: number): THREE.ShaderMaterial {
  const clone = src.clone();
  clone.uniforms = { ...src.uniforms, uLodDissolve: { value: 1 },
    uTreeScale: { value: scale }, uDensity: { value: density } };
  clone.userData.standRole = src.userData.standRole; // L0 hero vs L1-L3 far: separate nodes
  return tslTreeDissolveByRole(clone, src.userData.standRole);
}

/** R6d: a dissolve twin uses the generated variant of the SAME role as its settled base,
 *  so the one-sync-per-variant owner cannot let one bag overwrite the other's leaf bands. */
function tslTreeDissolveByRole(src: THREE.ShaderMaterial, role: unknown): THREE.ShaderMaterial {
  const volume = Object.prototype.hasOwnProperty.call(src.defines ?? {}, 'LEAF_INSTANCED');
  const pair = (role === 'hero' ? (volume ? S1 : S0) : (volume ? S1F : S0F)) as unknown as PairModule;
  return tslTreeMaterial(src, false, true, pair);
}

/** WebGL twin: a ShaderMaterial clone whose aBirth is read as a signed keep. */
export function glslTreeDissolveMaterial(src: THREE.ShaderMaterial): THREE.ShaderMaterial {
  const clone = src.clone();
  clone.uniforms = { ...src.uniforms, uLodDissolve: { value: 1 } };
  clone.defines = { ...clone.defines };
  delete clone.defines.OPAQUE_LEAF; // the dissolve needs the discard path
  return clone;
}

/** R6d: one dissolve twin per settled stand material, memoised. Kept here so the stand
 *  system's build() stays small and both backends share the same factory. */
export function createDissolveFactory(wg: boolean, owned: Array<{ dispose(): void }>,
  scale: number, density: number): (base: THREE.Material) => THREE.Material {
  const map = new Map<THREE.Material, THREE.Material>();
  return (base) => {
    let m = map.get(base);
    if (!m) {
      m = wg ? tslTreeDissolveMaterial(base as THREE.ShaderMaterial, scale, density)
        : glslTreeDissolveMaterial(base as THREE.ShaderMaterial);
      map.set(base, m); owned.push(m as never);
    }
    return m;
  };
}
