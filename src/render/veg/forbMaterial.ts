/* forbMaterial.ts - the ShaderMaterial for the forb draw: forb.vert.glsl +
 * forb.frag.glsl with the SHARED uniform bundle (U) spread by reference, so
 * time/wind/key/sky/fog/wet arrive exactly as the grass materials get them -
 * one clock, one wind, one sun for the whole near ground.
 * Inputs: FORBS_V1 through forbUniforms.ts (every tunable is a config number).
 * Outputs: one material + its own uniform bag; the system writes uAglFade and
 *   uDbg per frame, uMinY once at init.
 * Invariants: DoubleSide + camera-side flip in the frag (flat cards); depth
 *   write ON, transparent OFF (the dissolve is a dither discard, the same
 *   contract as the blades - sorted blending is not available on this pass).
 * How to change safely: new uniforms go in config/forbs.ts and
 *   forbUniforms.ts; never hard-code a number in the shader. */
import { hzDefines } from '../../lod/horizonRule';
import { realShadowDefines } from '../shared/realShadowDefines';
import * as THREE from 'three';
import { horizonCompiled } from '../../config/realism';
import { realDefines } from '../shared/realDefines';
import { resolveGlsl } from '../shared/glslIncludes';
import { U } from '../shared/uniforms';
import { uHorizon, uHorizonA, uHorizonB, uSkyAo } from '../shadow/horizonBake';
import { FORBS_V1 } from '../../config/forbs';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import { NEAR_HEAD_DANDELION_V1 } from '../../config/forbNearHeadDandelion';
import { NEAR_HEAD_POPPY_V1 } from '../../config/forbNearHeadPoppy';
import { NEAR_HEAD_YARROW_V1 } from '../../config/forbNearHeadYarrow';
import { forbColourUniforms, forbShapeUniforms, plumeUniforms, poppyCardUniforms } from './forbUniforms';
import vertSrc from '../../shaders/forb.vert.glsl?raw';
import fragSrc from '../../shaders/forb.frag.glsl?raw';

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);

export function createForbMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'forb',
    // CP1.6: the plant receives the sun's shadow. CP1.9s: its ambient reads the skyline map.
    defines: { ...realShadowDefines(), ...realDefines({ HORIZON: horizonCompiled() }), ...hzDefines() },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    uniforms: {
      ...U,
      // CP1.9s: the sky-visibility map pair + its strength (lib/horizon.glsl), the
      // singletons render/shadow/horizonBake.ts owns. forb.frag scales its hemisphere
      // ambient by horizonAmbient() and never the key.
      uHorizonA,
      uHorizonB,
      uHorizon,
      uSkyAo,
      ...forbShapeUniforms(),
      ...poppyCardUniforms(),
      ...plumeUniforms(),
      ...forbColourUniforms(),
      uFarFade: { value: new THREE.Vector2(FORBS_V1.fade.farFootM, FORBS_V1.fade.farM) },
      // AGL dissolve + the ?dandbg=1 probe, driven per frame by the system.
      uAglFade: { value: 1 },
      uDbg: { value: 0 },
      // The near-head hand-over (?nh=1, nearHeadSystem.ts): (active, fromM,
      // toM). Inactive by default, so the head card keeps every pixel it draws
      // today - the golden is untouched with the arm off.
      uNearHead: {
        value: new THREE.Vector3(0, NEAR_HEAD_V1.fadeFromM, NEAR_HEAD_V1.fadeToM)
      },
      // the dandelion pompom's own band, the same rule and the same off-by-default
      uNearDand: {
        value: new THREE.Vector3(
          0,
          NEAR_HEAD_DANDELION_V1.fadeFromM,
          NEAR_HEAD_DANDELION_V1.fadeToM
        )
      },
      // the yarrow corymb's own band, the same rule and the same off-by-default
      uNearYarrow: {
        value: new THREE.Vector3(
          0,
          NEAR_HEAD_YARROW_V1.fadeFromM,
          NEAR_HEAD_YARROW_V1.fadeToM
        )
      },
      // the poppy head's own band, the same rule (no species 3 in the field yet)
      uNearPoppy: {
        value: new THREE.Vector3(
          0,
          NEAR_HEAD_POPPY_V1.fadeFromM,
          NEAR_HEAD_POPPY_V1.fadeToM
        )
      },
      // the sea foot, written once at init by forbSystem
      uMinY: { value: 0 }
    } as unknown as Record<string, THREE.IUniform>
  });
}
