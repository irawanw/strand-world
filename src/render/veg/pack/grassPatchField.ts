/* grassPatchField.ts - instanced depth-marched impostors for the grass PATCH packs.
 *
 * The tree impostor (impostorRaster.createImpostor) is one draw per plant. A grass field
 * has tens of thousands of 2.5 m patches, so it must be ONE instanced draw: each patch is
 * a box instance whose local->world matrix is carried as four vec4 attributes, and the
 * fragment shader reuses impostorRaster.FRAG (IMP_INSTANCED) for the depth march + relight.
 *
 * Inputs: a LoadedPack (one grass variant), a list of patch placements {x,y,z,yaw,scale},
 *   and the shared world uniforms (+ camera). Outputs: one THREE.Mesh, hidden from the sea
 *   passes, with a per-frame camera update.
 * Invariants: the matrix is EXACTLY createImpostor's `base * T(bc)` (bc = 0,R*0.9,0 for a
 *   patch), so the atlas depth (dot(f,p)/R) decodes at the same surface as the single plant;
 *   deterministic placement comes from core/rng, never Math.random.
 * How to change safely: keep the matrix build in sync with createImpostor; the FRAG path is
 *   shared, so a shader change there applies to both.
 */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import type { LoadedPack } from './packLoader';
import { FRAG } from './impostorRaster';
import { bindSharedUniforms } from '../../shared/glslUniforms';
import { hideFromSeaPass } from '../../shared/seaPassHidden';

/** Per-patch placement in world metres (trunk/root base). */
export interface PatchPlacement { x: number; y: number; z: number; yaw: number; scale: number }

const VERT = /* glsl */ `
in vec3 iM0; in vec3 iM1; in vec3 iM2; in vec3 iM3;
out vec3 vLocal;
out vec3 vCamLocal;
out mat4 vPatchMat;
uniform vec3 uCameraPos;
uniform mat4 uViewProj;
void main() {
  vLocal = position;
  mat4 M = mat4(vec4(iM0, 0.0), vec4(iM1, 0.0), vec4(iM2, 0.0), vec4(iM3, 1.0));
  vPatchMat = M;
  vCamLocal = (inverse(M) * vec4(uCameraPos, 1.0)).xyz;
  gl_Position = uViewProj * M * vec4(position, 1.0);
}`;

export interface PatchField {
  mesh: THREE.Mesh;
  count: number;
  setCamera(cam: THREE.Camera): void;
  dispose(): void;
}

/** Build ONE instanced impostor draw for a whole grass patch field. */
export function createPatchField(pack: LoadedPack, placements: readonly PatchPlacement[]): PatchField {
  const R = pack.meta.radius ?? Math.max((pack.meta.height ?? 6) * 0.6, 4);
  const q = new URLSearchParams(pageSearch());
  const shade = Number(q.get('gimpShade')) > 0 ? Number(q.get('gimpShade')) : 0.42;
  const grid = pack.meta.atlas.grid || 8;
  const box = new THREE.BoxGeometry(R * 2.1, R * 2.1, R * 2.1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = box.index;
  geo.setAttribute('position', box.getAttribute('position'));
  const n = placements.length;
  const m0 = new Float32Array(n * 3), m1 = new Float32Array(n * 3);
  const m2 = new Float32Array(n * 3), m3 = new Float32Array(n * 3);
  const bc = new THREE.Vector3(0, R * 0.9, 0);
  const mat = new THREE.Matrix4(), tmp = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const p = placements[i]!;
    // base * T(bc), matching createImpostor: T(pos) * Ry(yaw) * S(scale) * T(bc).
    mat.makeTranslation(bc.x, bc.y, bc.z);
    tmp.makeScale(p.scale, p.scale, p.scale); mat.premultiply(tmp);
    tmp.makeRotationY(p.yaw); mat.premultiply(tmp);
    tmp.makeTranslation(p.x, p.y, p.z); mat.premultiply(tmp);
    const e = mat.elements;
    m0[i * 3] = e[0]!; m0[i * 3 + 1] = e[1]!; m0[i * 3 + 2] = e[2]!;
    m1[i * 3] = e[4]!; m1[i * 3 + 1] = e[5]!; m1[i * 3 + 2] = e[6]!;
    m2[i * 3] = e[8]!; m2[i * 3 + 1] = e[9]!; m2[i * 3 + 2] = e[10]!;
    m3[i * 3] = e[12]!; m3[i * 3 + 1] = e[13]!; m3[i * 3 + 2] = e[14]!;
  }
  geo.setAttribute('iM0', new THREE.InstancedBufferAttribute(m0, 3));
  geo.setAttribute('iM1', new THREE.InstancedBufferAttribute(m1, 3));
  geo.setAttribute('iM2', new THREE.InstancedBufferAttribute(m2, 3));
  geo.setAttribute('iM3', new THREE.InstancedBufferAttribute(m3, 3));
  geo.instanceCount = n;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
    defines: { IMP_INSTANCED: '' },
    uniforms: bindSharedUniforms(FRAG, {
      uCameraPos: { value: new THREE.Vector3() },
      uViewProj: { value: new THREE.Matrix4() },
      uAlbedo: { value: pack.albedo }, uNormal: { value: pack.normal },
      uGrid: { value: grid }, uRadius: { value: R }, uExtent: { value: R * 1.05 },
      uAtlasPx: { value: grid * pack.meta.atlas.px },
      uDissolve: { value: 1 },
      uCoverage: { value: 0.7 }, uLodBias: { value: -1 }, uDithMode: { value: 1 },
      // The grass atlas bakes its own leaf colour, so no tree-style tint is needed.
      uShade: { value: shade }, uTint: { value: new THREE.Vector3(1, 1, 1) }
    }),
    side: THREE.FrontSide, transparent: true
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  hideFromSeaPass(mesh, 'subTexel');
  return {
    mesh, count: n,
    setCamera(cam: THREE.Camera): void {
      (material.uniforms.uCameraPos!.value as THREE.Vector3).copy(cam.position);
      (material.uniforms.uViewProj!.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    },
    dispose(): void { geo.dispose(); material.dispose(); box.dispose(); }
  };
}
