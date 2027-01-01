/* fieldSunCaster.ts - HAB S1: crown shadows of the field forest from its impostors.
 * Purpose: every field tree (and every pool mesh tree, which stands on a field site) casts
 *   its crown into the sun cascades through the impostor (impostorSunMaterial: one atlas
 *   sample per shadow texel). No tree mesh, trunk or branch is drawn into a cascade.
 * Inputs: the field impostor mesh + its 64 m cells (fieldForestSetup), the immutable sorted
 *   instance arrays, the camera position, REAL_V1.shadow.splitM.
 * Outputs: one instanced mesh on no layer of its own (the shadow system enables the caster
 *   layer around its pass), registered for the far cascades (PT.8h H4: the near
 *   cascade is covered by the mesh pool's casters).
 * Invariants: the instance list holds the cells within the far split + one crown margin of
 *   the eye, independent of the view frustum (a tree behind you still shades the path in
 *   front); it is re-packed only when that CELL SET changes; keeps are ignored, so a tree's
 *   shadow never changes while its mesh/impostor hand-off dithers. ?fieldSun=0 = off (A/B).
 * How to change safely: cost is instances x cascades; widen the radius only with a bench.
 *   This module and the impostor material stay DYNAMIC imports: a static import changed
 *   the bundle's module order and the shared shadow nodes compiled without their sampler. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { forgetDraws } from '../shared/forgetDraws';
import { REAL_V1 } from '../../config/realism';
import { registerCaster, FAR_CASCADES } from '../shadow/shadowCasters';
import { CELL_M } from '../../world/scatter/treeBlocks';
import type { ForestField } from './forestField';
import { impostorKeepAt, IMPOSTOR_DENSITY } from '../../config/habitat/compositions/oakWoodland';

/** Crowns beyond the far split still throw shade into it when the sun is low.
 *  Exported so the far shade map's fade end can never drift from this reach. */
export const SUN_MARGIN_M = 40;

/** More trees than a 64 m cell can hold on the 5.5 m site lattice. */
const CELL_MAX = 144;

export async function installFieldSunCaster(imp: THREE.Mesh, field: ForestField): Promise<void> {
  if (new URLSearchParams(pageSearch()).get('fieldSun') === '0') return;
  const reach = REAL_V1.shadow.splitM[2] + SUN_MARGIN_M, { base, table } = field;
  const cap = (2 * Math.ceil(reach / CELL_M) + 3) ** 2 * CELL_MAX;
  const src = imp.geometry as THREE.InstancedBufferGeometry, geo = new THREE.InstancedBufferGeometry();
  geo.index = src.index;
  for (const [name, a] of Object.entries(src.attributes)) if (!(a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) geo.setAttribute(name, a);
  const aO = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  const aY = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
  const aS = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
  geo.setAttribute('iOrigin', aO); geo.setAttribute('iYaw', aY); geo.setAttribute('iScale', aS);
  // K2: the atlas layer of a multi-variant field (one caster for every variant).
  const aL = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
  geo.setAttribute('iLayer', aL);
  geo.instanceCount = 0;
  const { impostorSunMaterial } = await import('../veg/pack/impostorMaterialTsl');
  const { material, sync } = impostorSunMaterial((imp.material as THREE.ShaderMaterial).uniforms);
  const sun = new THREE.Mesh(geo, material);
  sun.name = 'impostor.field.sun';
  sun.frustumCulled = false;
  sun.layers.disableAll();
  sun.onBeforeRender = () => sync();
  imp.parent?.add(sun);

  let key = '';
  const update = (eye: THREE.Vector3): void => {
    const ix0 = Math.floor((eye.x - reach) / CELL_M), ix1 = Math.floor((eye.x + reach) / CELL_M);
    const iz0 = Math.floor((eye.z - reach) / CELL_M), iz1 = Math.floor((eye.z + reach) / CELL_M);
    const k = `${ix0},${iz0},${ix1},${iz1},${field.version}`;
    if (k === key) return;
    key = k;
    let dst = 0;
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
      const ci = table.at(ix, iz); if (ci < 0) continue;
      const c = { start: table.start[ci]!, count: table.count[ci]! };
      // PT.8h H4: same distance prefix as the main draw (hash-sorted ranges);
      // within the 200 m reach keep is 1 today, but the rule travels with
      // IMPOSTOR_DENSITY if the reach ever grows. Survivors scale-compensated.
      const dCell = Math.hypot((ix + 0.5) * CELL_M - eye.x, (iz + 0.5) * CELL_M - eye.z);
      const kp = impostorKeepAt(dCell);
      const n = Math.min(kp >= 1 ? c.count : Math.max(1, Math.ceil(c.count * kp)), cap - dst);
      if (n <= 0) continue;
      const comp = kp < 1 ? Math.min(IMPOSTOR_DENSITY.scaleCap, Math.sqrt(1 / kp)) : 1;
      (aO.array as Float32Array).set(base.o.subarray(c.start * 3, (c.start + n) * 3), dst * 3);
      (aY.array as Float32Array).set(base.y.subarray(c.start, c.start + n), dst);
      if (comp === 1) (aS.array as Float32Array).set(base.s.subarray(c.start, c.start + n), dst);
      else for (let k = 0; k < n; k++) (aS.array as Float32Array)[dst + k] = base.s[c.start + k]! * comp;
      (aL.array as Float32Array).set(base.l.subarray(c.start, c.start + n), dst);
      dst += n;
    }
    aO.needsUpdate = aY.needsUpdate = aS.needsUpdate = aL.needsUpdate = true;
    geo.instanceCount = dst;
  };
  // PT.8h H4: FAR_CASCADES - cascade 0 (10 m split) is covered by the mesh
  // pool's own casters; the field impostors only shade cascades 1+2.
  registerCaster({ provider: () => (geo.instanceCount > 0 ? [sun] : []), depthFor: () => material, cascades: FAR_CASCADES }, geo);
  src.addEventListener('dispose', () => { sun.removeFromParent(); forgetDraws(sun); geo.dispose(); material.dispose(); });
  imp.userData.sunUpdate = update;
  (window as unknown as { __FIELDSUN?: unknown }).__FIELDSUN = () => ({ drawn: geo.instanceCount, cap, reach });
  console.info(`[HAB S1] field sun caster: reach ${reach} m, cap ${cap} instances, all cascades`);
}
