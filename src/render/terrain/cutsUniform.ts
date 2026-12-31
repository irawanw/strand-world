/* cutsUniform.ts - the shared uniform values the view-detail slider moves
 * (config/detailRings.ts applyDetailRings -> syncDetailUniforms):
 *   CUTS_UNIFORM  the height-cut blend bands, pointed at by the terrain, grass and
 *                 rock materials so every surface moves together - a grass blade
 *                 or rock on a band the terrain no longer draws would float.
 *                 x fullToMidNearM, y fullToMidFarM, z midToLowNearM, w midToLowFarM
 *   GROUND_A/C, GROUND_FAR_SCALE  the ground texture distances (uGroundA/C,
 *                 uFarScale in render/materials/groundUniforms.ts).
 * Values are copied from HEIGHT_V1 / SPLAT_V1.render, never set directly. */
import * as THREE from 'three';
import { HEIGHT_V1 } from '../../config/terrain';
import { SPLAT_V1 } from '../../config/splat';

export const CUTS_UNIFORM = new THREE.Vector4();
export const GROUND_A = new THREE.Vector4();
export const GROUND_C = new THREE.Vector4();
export const GROUND_FAR_SCALE = { value: 0 };

export function syncDetailUniforms(): void {
  const h = HEIGHT_V1;
  const r = SPLAT_V1.render;
  CUTS_UNIFORM.set(h.fullToMidNearM, h.fullToMidFarM, h.midToLowNearM, h.midToLowFarM);
  GROUND_A.set(r.layersNearM, r.layersMidM, r.layersOutM, r.heightCut);
  GROUND_C.set(r.antiRepeatFlip, r.macroDesat, r.avgFromM, r.avgToM);
  GROUND_FAR_SCALE.value = r.farScaleToM;
}
syncDetailUniforms();
