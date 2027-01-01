/* impostorInstances.ts - R6g: ONE draw for N hand-written TSL impostors.
 * Each instance carries world origin (xyz), yaw and scale; the vertex Fn puts the camera in
 * instance space and the fragment reconstructs the world hit from those varyings. The pack's
 * atlas + shared light uniforms are the same bag the single impostor used.
 * How to change safely: keep the instance attribute names in sync with impostorInstancedTsl.ts. */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import type { LoadedPack } from './packLoader';
import { createImpostor, impostorRadius } from './impostorRaster';
import type { AtlasArrays } from './atlasArray';
import { impostorInstancedMaterial, bindTslSync } from './impostorMaterialTsl';
import { impostorBlendMaterial, imp3On } from './impostorBlendTsl';

export interface ImpPlacement {
  pos: THREE.Vector3;
  yaw: number;
  scale: number;
  /** K2 array mode: the variant's atlas layer and its bake radius (the unit proxy x R). */
  layer?: number;
  radius?: number;
}

/** Build one instanced impostor mesh. Nothing is added to the scene by this function.
 *  `initialKeep` is 1 for the H0 field probe and 0 for HAB H1, where the LOD decider
 *  owns every tree's keep (signed during a hand-off fade). */
/** A captured uniform back to its three type by length (2 Vector2, 3 Color, 4 Vector4). */
function crownValue(v: number[]): THREE.Vector2 | THREE.Color | THREE.Vector4 {
  if (v.length === 2) return new THREE.Vector2().fromArray(v);
  if (v.length === 3) return new THREE.Color().fromArray(v);
  return new THREE.Vector4().fromArray(v);
}

export function createImpostorInstances(pack: LoadedPack, placements: readonly ImpPlacement[],
  initialKeep = 1, arrays?: AtlasArrays, covTable?: THREE.DataTexture, groundShade = false): THREE.Mesh {
  const proto = createImpostor(pack, placements[0]!.pos, placements[0]!.scale);
  const glslMat = proto.mesh.material as THREE.ShaderMaterial;
  // K2: with atlas arrays every variant shares ONE unit proxy (R = 1); an instance's scale
  // carries its own bake radius and `iLayer` picks its atlas layer.
  const R0 = impostorRadius(pack);
  // K5: the bake's per-mip coverage cut (pack meta) for the 3-view blend material (?imp3=1).
  const look = pack.meta.atlas as { covThr?: number[]; crownLook?: Record<string, number[]> };
  glslMat.uniforms.uCovThr = { value: look.covThr ?? [] };
  // The stand material's own crown rows, captured by the bake: the relight then runs on the mesh's
  // values, not the oak-lab defaults addCrownUniforms falls back to.
  for (const [k, v] of Object.entries(look.crownLook ?? {})) glslMat.uniforms[k] = { value: crownValue(v) };
  // A 'vec3' pack (plain averaged normals, depth in aux.b) is readable ONLY by the blend material.
  const vec3 = (pack.meta.atlas as { normalEnc?: string }).normalEnc === 'vec3', blend = imp3On() || vec3;
  // The sun caster (impostorSunMaterial) reads crown depth from aux instead of normal.b for these.
  glslMat.uniforms.uNormalVec3 = { value: vec3 ? 1 : 0 };
  // user 12-18: a PT tree pack (ptImpostorBake, meta.atlas.ptAo = its leaf ORM mean ao) relights with
  // the PT leaf mesh's maths; ?ptImpOld=1 = the stand shadeTree relight.
  const ptM = pack.meta.atlas as { ptAo?: number; ptRough?: number };
  const ptLeaf = typeof ptM.ptAo === 'number' && !(typeof location !== 'undefined'
    && new URLSearchParams(pageSearch()).get('ptImpOld') === '1') ? { ao: ptM.ptAo, rough: ptM.ptRough ?? 1 } : null;
  const mat = blend ? impostorBlendMaterial(glslMat, arrays, covTable, groundShade, ptLeaf) : impostorInstancedMaterial(glslMat, arrays);
  // HAB H1e: reuse the PROTO's own proxy geometry. createImpostor builds BoxGeometry(R*2.1)
  // = the atlas frame; rebuilding it from meta.bounds made the march map a smaller box onto
  // the full frame and magnified the tree. The proto's matrix carries the atlas centre bc;
  // the instanced material takes that offset through iOrigin instead (see standFarSetup).
  const box = proto.mesh.geometry as THREE.BufferGeometry;
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = box.index;
  for (const name of ['position', 'normal', 'uv']) {
    const a = box.getAttribute(name);
    if (!a) continue;
    if (arrays && name === 'position') {
      const p = (a.array as Float32Array).map((v) => v / R0);
      geo.setAttribute(name, new THREE.BufferAttribute(p, 3));
    } else geo.setAttribute(name, a);
  }
  const origin = new Float32Array(placements.length * 3);
  const yaw = new Float32Array(placements.length), scale = new Float32Array(placements.length);
  const layer = new Float32Array(placements.length);
  placements.forEach((p, i) => {
    origin.set([p.pos.x, p.pos.y, p.pos.z], i * 3);
    yaw[i] = p.yaw; scale[i] = arrays ? p.scale * (p.radius ?? R0) : p.scale;
    layer[i] = p.layer ?? 0;
  });
  if (arrays) geo.setAttribute('iLayer', new THREE.InstancedBufferAttribute(layer, 1));
  geo.setAttribute('iOrigin', new THREE.InstancedBufferAttribute(origin, 3));
  geo.setAttribute('iYaw', new THREE.InstancedBufferAttribute(yaw, 1));
  geo.setAttribute('iScale', new THREE.InstancedBufferAttribute(scale, 1));
  // HAB H1: the per-instance signed keep. A positive keep draws when bayer <= keep,
  // a negative one when bayer > |keep|, the exact complement of the mesh fade twin.
  const keep = new Float32Array(placements.length).fill(initialKeep);
  const keepAttr = new THREE.InstancedBufferAttribute(keep, 1);
  // Static usage on purpose: three's WebGPU Attributes.update re-uploads any DynamicDrawUsage
  // buffer on every render(); this one changes only through needsUpdate + updateRanges.
  geo.setAttribute('iKeep', keepAttr);
  geo.instanceCount = placements.length;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'impostor.instances';
  mesh.frustumCulled = false;
  if (!mesh.matrixWorld.equals(new THREE.Matrix4())) console.warn('[R6g] instanced mesh matrixWorld is not identity');
  mesh.userData.setKeep = (values: ArrayLike<number>): void => {
    for (let i = 0; i < keep.length; i++) keep[i] = values[i] ?? initialKeep;
    keepAttr.needsUpdate = true;
  };
  bindTslSync(mesh, mat);
  return mesh;
}

/** PT.13 CP2: refill a mounted field's per-instance attributes IN PLACE - the mesh, its
 *  ONE material and the baked pack survive every tile crossing (a new TSL material and
 *  proto impostor per remount was the fly hitch). `data` is stride 6 as
 *  fieldPlacementsInto writes it: x, y, z, yaw, scale, layer, with `scale` still
 *  pre-radius; a geometry that carries iLayer (atlas-array field) multiplies the layer's
 *  bake radius in, exactly like createImpostorInstances. `radius` is that per-layer
 *  radius (absent = a single-pack field, iScale keeps the raw scale).
 *  Buffers grow x1.5 only when n passes the capacity the mount allocated.
 *  iKeep is filled 1 for a grown buffer: a zeroed keep would cull the new instances.
 *  Callers that own a keep pool must not refill (the tree field keeps its culler). */
export function refillImpostorInstances(mesh: THREE.Mesh, data: Float32Array, n: number,
  radius?: readonly number[]): void {
  const g = mesh.geometry as THREE.InstancedBufferGeometry;
  let o = g.getAttribute('iOrigin') as THREE.InstancedBufferAttribute;
  let y = g.getAttribute('iYaw') as THREE.InstancedBufferAttribute;
  let s = g.getAttribute('iScale') as THREE.InstancedBufferAttribute;
  let l = g.getAttribute('iLayer') as THREE.InstancedBufferAttribute | undefined;
  const keep = g.getAttribute('iKeep') as THREE.InstancedBufferAttribute | undefined;
  if (n > o.count) {
    const cap = Math.ceil(n * 1.5);
    const grow = (name: string, itemSize: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * itemSize), itemSize);
      g.setAttribute(name, a);
      return a;
    };
    o = grow('iOrigin', 3); y = grow('iYaw', 1); s = grow('iScale', 1);
    if (l) l = grow('iLayer', 1); // planner 06:30: a stale iLayer would drop layer writes past its end
    if (keep) {
      const k = grow('iKeep', 1);
      (k.array as Float32Array).fill(1);
      k.addUpdateRange(0, cap); k.needsUpdate = true;
    }
  }
  const O = o.array as Float32Array, Y = y.array as Float32Array, S = s.array as Float32Array;
  const L = l ? l.array as Float32Array : null;
  const useR = L !== null && radius !== undefined;
  for (let i = 0; i < n; i++) {
    const d = i * 6, k = data[d + 5]!;
    O[i * 3] = data[d]!; O[i * 3 + 1] = data[d + 1]!; O[i * 3 + 2] = data[d + 2]!;
    Y[i] = data[d + 3]!;
    S[i] = useR ? data[d + 4]! * radius![k]! : data[d + 4]!;
    if (L) L[i] = k;
  }
  for (const a of [o, y, s, l] as Array<THREE.InstancedBufferAttribute | undefined>) {
    if (!a) continue;
    a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true;
  }
  g.instanceCount = n;
}
