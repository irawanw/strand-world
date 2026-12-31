/* nearHeadYarrowMaterial.ts - the material for the near yarrow cluster
 * (nearHeadYarrowGeometry.ts + shaders/forbHeadYarrow.*.glsl).
 * Purpose: pack config/forbNearHeadYarrow.ts into the uniforms the two shaders
 *   declare, on top of the forb field's shared U bundle (the same bag the card and
 *   the other near heads read, so key light, sky, ground, wind and the plant table
 *   cannot disagree between the two drawings of the same plant).
 * Inputs: the forb system's uniform bag; NEAR_HEAD_YARROW_V1.
 * Outputs: a THREE.ShaderMaterial with uActive/uMinY/uDbgHead at their safe defaults
 *   (0 / 0 / 0) - nearHeadSystem.ts sets them every frame.
 * Invariants: every u* the yarrow shaders declare is set HERE (a missing one arrives
 *   as (0,0,0,0) and silently deletes structure - the lesson written at the top of
 *   nearHeadMaterial.ts); alphaToCoverage is on because the petal cut is an ALPHA
 *   cut, and the material stays opaque with depth write on.
 * How to change safely: a new uniform goes into the shader declaration AND here, in
 *   the same commit. */
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { NEAR_HEAD_YARROW_V1 } from '../../config/forbNearHeadYarrow';
import type { NearHeadYarrowConfig } from '../../config/forbNearHeadYarrow';
import yarrowVertSrc from '../../shaders/forbHeadYarrow.vert.glsl?raw';
import yarrowFragSrc from '../../shaders/forbHeadYarrow.frag.glsl?raw';
import { col, headMaterial, v4 } from './headUniforms';

const VERT = resolveGlsl(yarrowVertSrc);
const FRAG = resolveGlsl(yarrowFragSrc);

/** the shape numbers: the hand-over band, the dome count, the per-plant spread and
 * how far a card's normal is pulled toward the eye. */
const yarrowShape = (c: NearHeadYarrowConfig): Record<string, THREE.IUniform> => ({
  uFade: { value: new THREE.Vector2(c.fadeFromM, c.fadeToM) },
  uDomes: v4(c.domeCount[0], c.domeCount[1], 0, 0),
  uJit: v4(c.yawJitterRad, c.posJitter, c.rotJitterRad, c.sizeJitter),
  uFace: { value: c.floretFace }
});

/** round 2 paint: the photo's petal range, its cream bead centre, the deep olive of
 * the gaps and the stalk green - all LINEAR (docs/TUNING.md). The stalks are the
 * photo's (90,104,39); the shared forb stem green reads lime. */
const yarrowPaint = (c: NearHeadYarrowConfig): Record<string, THREE.IUniform> => ({
  uPetal: col(c.petalCol),
  uPetalLight: col(c.petalLightCol),
  uPetalShade: col(c.petalShadeCol),
  uCentre: col(c.centreCol),
  uCentreLight: col(c.centreLightCol),
  uCentreSeam: col(c.centreSeamCol),
  uDeep: col(c.deepShadeCol),
  uStem: col(c.stemCol),
  uHead: v4(c.centreFrac, c.petalShade, c.petalCount[0], c.petalCount[1]),
  // beads: rings across the centre, and the angular cells (~18 => 15-25 beads)
  uBeads: { value: new THREE.Vector2(c.beadRings, c.beadRings * 0.95) },
  // the petal edge's AA floor, in SDF units (config aaFloor)
  uAA: { value: new THREE.Vector2(c.aaFloor, 0) },
  // (petal lift toward the light end, under layer solid) - see the config comments
  uExtra: { value: new THREE.Vector2(c.petalHold, c.underSolid) },
  uPaint: v4(c.rimDark, c.rimCool, c.coreShade, c.underDeep),
  uLight: v4(c.beadSeam, c.shadeFloor, c.ambGain, 1.0)
});

/** the yarrow head's material; `forbUniforms` is the forb field's own bag */
export function createNearHeadYarrowMaterial(
  forbUniforms: Record<string, THREE.IUniform>,
  c: NearHeadYarrowConfig = NEAR_HEAD_YARROW_V1
): THREE.ShaderMaterial {
  return headMaterial('forbHeadYarrowNear', VERT, FRAG, forbUniforms, {      ...yarrowShape(c),
      ...yarrowPaint(c),
      // armed flag x AGL fade, the sea foot and the ?nhDbg=1 probe
      uActive: { value: 0 },
      uMinY: { value: 0 },
      uDbgHead: { value: 0 }
  });
}
