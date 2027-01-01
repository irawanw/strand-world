/* waterMaterialTsl.ts - W3: WebGPU sea surface material. The maths comes from
 * build-time generated water.vert.glsl + water.frag.glsl (a single module, so the
 * three varyings are shared nodes). Both main() bodies are mirrored 1:1 here;
 * the sea passes (sim, depth, shore, mirror, foam) stay backend-neutral CPU side.
 * How to change safely: edit both shaders and this glue in one commit, then run the
 * beach + u1 same-pose pairs on both backends. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, If, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, float,
  length, log2, max, mix, positionLocal, screenCoordinate, select, vec2, vec3, vec4
} from 'three/tsl';
import * as SEA from '../../shaders/water.vert.glsl?tsl&variant=default';
import { urlParam } from '../../core/urlQuery';

type Bag = Record<string, { value: unknown }>;
let live: Bag = {};

function copyLive(): void {
  for (const [name, node] of Object.entries(SEA)) {
    const src = live[name];
    if (!src || !node || typeof node !== 'object' || !('value' in node)) continue;
    const v = src.value as { isColor?: boolean; r?: number; g?: number; b?: number };
    const curSlot = (node as { value: unknown }).value as
      { isVector2?: boolean; isVector3?: boolean; isVector4?: boolean; set?: (...a: number[]) => void };
    if (Array.isArray(v) && curSlot && typeof curSlot === 'object' &&
      (curSlot.isVector2 || curSlot.isVector3 || curSlot.isVector4) && curSlot.set) {
      // The shared sea bag keeps the sim's cascade lengths as a plain number[],
      // but the shader declares `uniform vec4 uLength`. A TSL vector uniform
      // cannot be uploaded from an array (it reads .x/.y/.z/.w), so the array
      // becomes the vector the declaration asked for. Without this the wave
      // uv is NaN and every displacement texture samples as zero: a dead-flat
      // sea across the whole bay.
      curSlot.set(...(v as unknown as number[]));
      continue;
    }
    if (v?.isColor === true) {
      // GLSL declares these as vec3; the shared bag holds THREE.Color. Handing a
      // Color object to a TSL vec3 uniform uploads NaN (it has no .x/.y/.z), which
      // poisons the sea's key light, in-scatter, reflection and fog -> black water.
      const cur = (node as { value: { isVector3?: boolean; set?: (x: number, y: number, z: number) => void } }).value;
      if (cur?.isVector3 && cur.set) cur.set(v.r ?? 0, v.g ?? 0, v.b ?? 0);
      else (node as { value: unknown }).value = new THREE.Vector3(v.r ?? 0, v.g ?? 0, v.b ?? 0);
    } else {
      (node as { value: unknown }).value = src.value;
    }
  }
}

/** The vertex stage: camera-centred polar grid displaced by the FFT cascades. */
const vertex = Fn(() => {
  const p = positionLocal;
  const r = length(p.xz);
  const scale = select(r.greaterThan(6000), float(1), SEA.uGridScale);
  const xz = cameraPosition.xz.add(p.xz.mul(scale));
  const stepF = select(r.greaterThan(SEA.uWaveOuterM), SEA.uTailStep, SEA.uCellStep);
  const cell = max(r, float(1)).mul(stepF).mul(scale);
  const lod = log2(cell.mul(256).div(SEA.uLength)).add(1);
  const sh = SEA.shoreSampleVertex(xz);
  const d = SEA.waterDisplacement(xz, lod).add(SEA.shoreWaves(xz, sh).get('disp'));
  const world = vec3(xz.x.add(d.x), SEA.uSeaLevel.add(d.y), xz.y.add(d.z));
  SEA.vWorld.assign(world);
  const view = cameraViewMatrix.mul(vec4(world, 1));
  SEA.vView.assign(view.xyz);
  SEA.vViewDepth.assign(view.z.negate());
  return cameraProjectionMatrix.mul(view);
});

/** The fragment stage: mirror `void main()` in water.frag.glsl exactly. */
const fragment = Fn(() => {
  // SeaState's nested Shore member has no default const, so give it an
  // explicit value; .toVar() is what makes the per-field writes below land.
  const shoreInit = SEA.Shore(vec3(), vec2(), float(0), vec4(), float(0), vec2(), float(0), float(0));
  const st = SEA.SeaState({ shore: shoreInit }).toVar('st');
  st.get('p').assign(SEA.vWorld.xz);
  st.get('uv').assign(screenCoordinate.xy.div(SEA.uResolution));
  SEA.seaWaves(st);
  SEA.seaNormal(st);
  SEA.seaRoughness(st);
  SEA.seaLight(st);
  SEA.seaFoamSources(st);
  If(st.get('under'), () => {
    SEA.seaUnderSide(st);
  }).Else(() => {
    SEA.seaRefraction(st);
    SEA.seaBody(st);
    SEA.seaReflection(st);
    SEA.seaSpecular(st);
    st.get('src').assign(mix(st.get('body'), st.get('refl'), st.get('F')).add(st.get('spec')));
    st.get('alpha').assign(mix(clamp(float(0.22).add(float(6).mul(st.get('F'))), 0, 1), float(1), SEA.uRefractOn));
    SEA.seaFoamLayer(st);
    SEA.seaDebug(st);
    st.get('col').assign(st.get('src'));
  });
  SEA.seaFog(st);
  return vec4(st.get('col'), st.get('alpha'));
});

export function createWaterMaterialTsl(bag: Bag): THREE.Material {
  live = bag;
  copyLive();
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true // else three.js draws it twice, back then front, with two shaders
  });
  mat.name = 'sea.surface.tsl';
  mat.vertexNode = vertex();
  // ONE side-effecting Fn call feeds ONE material slot: NodeMaterial builds
  // colorNode into diffuseColor (including its alpha). Reading out.rgb and
  // out.a in two slots made three rebuild the chain in different places, so
  // the alpha read happened before the If/Else wrote it.
  mat.colorNode = fragment();
  // &seaDbg=1: constant magenta sea. Lower half magenta -> mesh drawn, shading
  // outputs 0; lower half still black -> the water mesh is not drawn on WebGPU.
  if (urlParam('seaDbg') === '1') {
    mat.colorNode = vec3(1, 0, 1);
    mat.opacityNode = float(1);
  }
  return mat as unknown as THREE.Material;
}

/** TSL binds values, not uniform objects: refresh every frame. */
export function syncWaterTsl(): void { copyLive(); }

/** WebGPU binds the four slope cascades as one 2D-array texture (the fragment
 *  stage can sample at most 16 textures; the GLSL samples 18). */
export function setSlopeArrayTexture(tex: THREE.Texture): void {
  (SEA as unknown as { uSlopeArray: { value: THREE.Texture } }).uSlopeArray.value = tex;
}
