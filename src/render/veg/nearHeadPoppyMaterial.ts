/* nearHeadPoppyMaterial.ts - the material for the near POPPY head
 * (nearHeadPoppyGeometry.ts + shaders/forbHeadPoppy.*.glsl).
 * Purpose: pack config/forbNearHeadPoppy.ts into the uniforms the two shaders declare,
 *   on top of the forb field's shared U bundle - the same bag the card and the other
 *   near heads read, so key light, sky, ground, wind and the plant table cannot
 *   disagree between the two drawings of the same plant.
 * Inputs: the forb system's uniform bag; NEAR_HEAD_POPPY_V1.
 * Outputs: a THREE.ShaderMaterial with uActive/uMinY/uBud at their safe defaults
 *   (0 / 0 / the config's budShow) - nearHeadSystem.ts sets the first two every frame.
 * Invariants: every u* the poppy shaders declare is set HERE (a missing one arrives as
 *   (0,0,0,0) and silently deletes structure - the lesson written at the top of
 *   nearHeadMaterial.ts); the three vec4 packs are the ones the shaders' header
 *   comments name, in that order; the material is opaque with depth write on - the
 *   poppy's silhouette IS its mesh, so unlike the yarrow it needs no alpha cut.
 * How to change safely: a new uniform goes into the shader declaration AND here, in the
 *   same commit. */
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { NEAR_HEAD_POPPY_V1 } from '../../config/forbNearHeadPoppy';
import type { NearHeadPoppyConfig } from '../../config/forbNearHeadPoppy';
import poppyVertSrc from '../../shaders/forbHeadPoppy.vert.glsl?raw';
import poppyFragSrc from '../../shaders/forbHeadPoppy.frag.glsl?raw';
import { col, headMaterial, v4 } from './headUniforms';

const VERT = resolveGlsl(poppyVertSrc);
const FRAG = resolveGlsl(poppyFragSrc);

/** the shape numbers: the hand-over band and the per-plant spread. */
const poppyShape = (c: NearHeadPoppyConfig): Record<string, THREE.IUniform> => ({
  uFade: { value: new THREE.Vector2(c.fadeFromM, c.fadeToM) },
  uJit: v4(c.headYawRad, c.seatJitter, c.azimJitterRad, c.sizeJitter),
  uBud: { value: c.budShow }
});

/** the paint, LINEAR light (the photo's sRGB means are in the config's comments and in
 * docs/TUNING.md). The packs match the shaders' header comments exactly. */
const poppyPaint = (c: NearHeadPoppyConfig): Record<string, THREE.IUniform> => ({
  uPetal: col(c.petalLitCol),
  uPetalDeep: col(c.petalDeepCol),
  uPetalFold: col(c.petalFoldCol),
  uPetalSun: col(c.petalSunCol),
  uDeep: col(c.deepCol),
  uStamen: col(c.stamenCol),
  uOvary: col(c.ovaryCol),
  uStigma: col(c.stigmaCol),
  uBudCol: col(c.budCol),
  uCapsule: col(c.capsuleCol),
  uStem: col(c.stemCol),
  uTransmit: col(c.transmitCol),
  uPaint: v4(c.petalHold, c.blotchLen, c.blotchShare, c.transmitGain),
  uLight: v4(c.shadeFloor, c.ambGain, c.keyGain, c.veinCount),
  uFuzz: v4(c.budFringe, c.budFuzzFreq, c.stigmaRays, c.stigmaWidth),
  uCaps: { value: c.capsuleShare }
});

/** the poppy head's material; `forbUniforms` is the forb field's own bag */
export function createNearHeadPoppyMaterial(
  forbUniforms: Record<string, THREE.IUniform>,
  c: NearHeadPoppyConfig = NEAR_HEAD_POPPY_V1
): THREE.ShaderMaterial {
  return headMaterial('forbHeadPoppyNear', VERT, FRAG, forbUniforms, {
    ...poppyShape(c),
    ...poppyPaint(c),
    // armed flag x AGL fade, the sea foot, and the ?nhDbg=1 probe
    uActive: { value: 0 },
    uMinY: { value: 0 }
  });
}
