/* grassKindUniforms.ts - the per-kind uniform values of the grass program.
 *
 * Grouped by the shader stage that reads them, in the same order and with the
 * same group names as shaders/grass/bladeUniforms.glsl, so a uniform is found
 * in one place on each side. Every value comes from one config field
 * (config/grass/*.ts). shaderUniforms.test.ts fails if the shader declares a
 * uniform no group sets. Moss differs only by numbers, plus `isMoss` (uKind,
 * and no taper: a cushion's profile is its two rings).
 * How to change safely: add the key to the group of the stage that reads it. */
import * as THREE from 'three';
import { GRASS_V1, type GrassKindTuning } from '../../config/grass';
import { habitatGrass } from '../../config/habitatLab';
import { SPLAT_V1 } from '../../config/splat';
import { LOD_V1 } from '../../config/terrain';
import { U } from '../shared/uniforms';
import { uMacroBakeM, uMacroTex, uMacroTexCfg } from '../materials/macroTexture';
import { uHorizon, uHorizonA, uHorizonB, uSkyAo } from '../shadow/horizonBake';
import { formFadeRanges, layoutParams } from './grassLayout';
import { perfLook } from '../../config/perfLook';
import { REAL_V1 } from '../../config/realism';
import { GRASS_SHAPE_OFF } from '../../config/realismGrass';
import { realGroupArmed } from '../shared/realDefines';

type Bag = Record<string, { value: unknown }>;

/** Shared by reference with every grass material, so the debug panel's `image`
 * knobs reach them all live (config/perfLook.ts holds the values). */
const BLADE_LOOK = {
  uBladeMax: { value: new THREE.Vector2() },
  uMinPxScale: { value: 1 },
  uRoundScale: { value: 1 },
  uFoldScale: { value: 1 }
};

/** Copy perfLook into the shared blade uniforms; returns them. */
export function syncBladeLook(): typeof BLADE_LOOK {
  BLADE_LOOK.uBladeMax.value.set(
    perfLook.bladeMaxWidthM,
    perfLook.bladeMaxRatio > 0 ? 1 / perfLook.bladeMaxRatio : 0
  );
  BLADE_LOOK.uMinPxScale.value = perfLook.bladeMinPxScale;
  BLADE_LOOK.uRoundScale.value = perfLook.bladeRoundScale;
  BLADE_LOOK.uFoldScale.value = perfLook.bladeFoldScale;
  return BLADE_LOOK;
}

const v2 = (p: readonly [number, number]): THREE.Vector2 => new THREE.Vector2(p[0], p[1]);
const rgb = (c: readonly [number, number, number]): THREE.Color => new THREE.Color(c[0], c[1], c[2]);

function placementUniforms(kind: GrassKindTuning): Bag {
  return {
    uGridN: { value: GRASS_V1.gridN },
    uBladesNear: { value: kind.bladesNear },
    uPatchM: { value: GRASS_V1.patchM },
    uFarM: { value: kind.farM },
    /* CP2.5c: the (r0, farM, fadeM) triple lib/bladeCover.glsl turns into bladeCoverAt(d).
     * r0 is the number uRankR0 used to carry on its own; the ground material gets the same
     * triple from the BLADE kind so the two never drift. */
    uBladeCover: { value: new THREE.Vector3(layoutParams(kind).r0, kind.farM, kind.fadeM) },
    uRankSMin: { value: layoutParams(kind).sMin },
    uTussockShare: { value: kind.tussockShare },
    uClumpCellM: { value: kind.clumpCellM },
    uClumpPull: { value: kind.clumpPull },
    uClumpJitter: { value: kind.clumpJitter },
    uClumpEmpty: { value: kind.clumpEmpty },
    uClumpSize: { value: v2(kind.clumpSize) },
    uClumpRound: { value: kind.clumpRound ?? 0 },
    uClumpShape: {
      value: new THREE.Vector4(
        kind.clumpLobes?.[0] ?? 0,
        kind.clumpLobes?.[1] ?? 1,
        kind.clumpEmptyFieldM ?? 0,
        kind.clumpEmptyCut ?? 0
      )
    }
  };
}

function groundUniforms(kind: GrassKindTuning, isMoss: boolean): Bag {
  return {
    uMinY: { value: 0 }, // the system writes sea level + margin each frame
    uMinNy: { value: Math.cos(((kind.slopeMaxDeg + 8) * Math.PI) / 180) },
    uDensityScale: { value: 1 },
    uFieldScaleM: { value: kind.fieldScaleM },
    // the same world -> field mapping the ground uses (lib/ground.glsl uFieldInv)
    uFieldInv: { value: 1 / LOD_V1.worldSizeM },
    uFieldDens: { value: v2(kind.fieldDens) },
    // the composition's moisture height range; (1,1) = off (docs/G13_HABITAT.md 4 H3)
    uMoistHeight: { value: v2(habitatGrass().moistHeight) },
    // the dry-tip band and the tone patchwork; shipped = today's pixels (H3)
    uDryTip: { value: v2(habitatGrass().dryTip) },
    uTonePatchM: { value: habitatGrass().tonePatchM },
    // (warp, feather scale, feather gain, straw strength) and the straw colour
    uToneWarp: {
      value: new THREE.Vector4(
        habitatGrass().toneWarpFrac,
        habitatGrass().toneFeatherScale,
        habitatGrass().toneFeatherGain,
        habitatGrass().toneStrawK
      )
    },
    uToneStraw: { value: new THREE.Vector3(...habitatGrass().toneStraw) },
    uCarpetDensFloor: { value: kind.carpetDensFloor },
    uKind: { value: isMoss ? 1 : 0 }
  };
}

function heightUniforms(kind: GrassKindTuning): Bag {
  // a blade of a patch sits at least rebuildDistM + bakeWalkM nearer the tier
  // bound than its patch's dNear reads - the margin the fade windows end on.
  const fades = formFadeRanges(kind, GRASS_V1.rebuildDistM + GRASS_V1.bakeWalkM);
  return {
    uHeightRange: { value: new THREE.Vector2(kind.heightMinM, kind.heightMaxM) },
    /* RL2.2 CP2.2: real mode spreads the length with the shape group instead of
     * the kind's exponent - for the BLADE kind and its near lattice only. Turf is
     * a mown lawn and moss a cushion; neither is the sward this look is being built
     * for, so both keep their own heightExp. Identity on the kind object, and the
     * same predicate in world/scatter/grassBlade.ts bladeOf. */
    uHeightExp: {
      value: realGroupArmed('SHAPE') && kind !== GRASS_V1.turf && kind !== GRASS_V1.moss
        ? REAL_V1.grass.shape.lenSpreadExp
        : kind.heightExp
    },
    /* CP2.2c R2: the far end of the length-spread fade (bladeBaseHeight over
     * uFan3Fade) is ALWAYS the kind's own exponent, armed or not, so the far
     * population is live's in both arms and the OFF arm is an exact identity. */
    uHeightExpFar: { value: kind.heightExp },
    uFieldHeight: { value: v2(kind.fieldHeight) },
    uCarpetHeight: { value: v2(kind.carpetHeight) },
    uClumpHeight: { value: v2(kind.clumpHeight) },
    uWidthBoostMax: { value: kind.widthBoostMax },
    uSparseHeightGain: { value: kind.sparseHeightGain },
    uFadeM: { value: kind.fadeM },
    uFormLin: { value: v2(fades.lin) },
    uFan2Fade: { value: v2(fades.fan2) },
    uFan3Fade: { value: v2(fades.fan3) },
    uClumpRange: { value: v2(kind.clumpRange) },
    uTallStemShare: { value: kind.tallStemShare },
    uTallStemGain: { value: kind.tallStemGain },
    uHeightCeil: { value: kind.heightCeilM },
    uSeedStemShare: { value: kind.seedStemShare },
    uSeedStemHeight: { value: kind.seedStemHeight },
    uLeafLength: { value: v2(kind.leafLength) }
  };
}

function widthUniforms(kind: GrassKindTuning): Bag {
  return {
    uWidthRange: { value: new THREE.Vector2(kind.widthMinM, kind.widthMaxM) },
    uCarpetWidth: { value: v2(kind.carpetWidth) },
    uMinPxWidth: { value: kind.minPxWidth },
    uPxPerMetre: { value: 1000 }, // the system writes it each frame
    uSeedStemWidth: { value: kind.seedStemWidth },
    uLeafWidth: { value: kind.leafWidth },
    uWidthTallFromM: { value: kind.widthTallFromM },
    uWidthTallScale: { value: kind.widthTallScale },
    // the hard look limits (config/perfLook.ts): the same values for EVERY kind
    // and tier, ratio given as width/length (1/N for a 1:N cap), 0 = off.
    uBladeMax: syncBladeLook().uBladeMax,
    uMinPxScale: BLADE_LOOK.uMinPxScale,
    uRoundScale: BLADE_LOOK.uRoundScale,
    uLeafRootFrac: { value: v2(kind.leafRootFrac) },
    uLeafLeanDeg: { value: v2(kind.leafLeanDeg) }
  };
}

function frameAndVertexUniforms(kind: GrassKindTuning, isMoss: boolean): Bag {
  /* RL2.1 CP2.1 (docs/realism/R2_grass.md): the arch parabola and the lodged share.
   * Live takes GRASS_SHAPE_OFF, where uArch = 0 and uLodge.x = 0 make every added term
   * in bladeHeight.glsl and bladeVertex.glsl exactly 0. `?rk=SHAPE` is the A/B. */
  const shape = realGroupArmed('SHAPE') ? REAL_V1.grass.shape : GRASS_SHAPE_OFF;
  return {
    uFaceYawBlend: { value: kind.faceYawBlend },
    uSwayRate: { value: kind.swayRateRadPerS },
    uLeanPerMps: { value: kind.windSin },
    uGustLean: { value: kind.windGust },
    uPhaseJitter: { value: kind.phaseJitter },
    uCurl: { value: kind.curl },
    uTaper: { value: isMoss ? 1.0 : 0.12 },
    uTipTaperFrom: { value: kind.tipTaperFrom },
    uDroopRange: { value: v2(kind.droop) },
    uCarpetBend: { value: v2(kind.carpetBend) },
    uClumpLean: { value: kind.clumpLeanRad },
    uCrossShare: { value: kind.crossShare },
    uCrossLeanDeg: { value: v2(kind.crossLeanDeg) },
    uLeafDroop: { value: kind.leafDroop },
    uGroundNormalMix: { value: kind.groundNormalMix },
    uArch: { value: new THREE.Vector3(shape.arch[0]!, shape.arch[1]!, shape.archLongBias) },
    uWidthProf: {
      value: new THREE.Vector4(
        shape.widthBellyAt,
        shape.widthRootK,
        shape.widthTipFrom,
        shape.widthTipK
      )
    },
    uLodge: {
      value: new THREE.Vector4(
        shape.lodgeShare,
        shape.lodgeDeg[0]!,
        shape.lodgeDeg[1]!,
        shape.lodgeLenK
      )
    }
  };
}

function colourUniforms(kind: GrassKindTuning): Bag {
  return {
    uLushColour: { value: rgb(kind.lushColour) },
    uStrawColour: { value: rgb(kind.strawColour) },
    uTipColour: { value: rgb(kind.tipColour) },
    uDryMix: { value: kind.dryMix },
    uDryFieldMax: { value: kind.dryFieldMax },
    uDryYellowTint: { value: kind.dryYellowTint },
    // the SAME wet-hollow factor the ground applies, so blade and floor darken together
    uMossHollowDark: { value: SPLAT_V1.render.mossGround.hollowDark },
    uClumpHue: { value: kind.clumpHue },
    uClumpZone: { value: new THREE.Vector3(...(kind.clumpZone ?? [1, 1, 1])) },
    uClumpLight: { value: kind.clumpLight ?? 0 },
    uPatchVar: { value: new THREE.Vector4(...(kind.patchVar ?? [1, 0, 0, 0])) },
    uHueCurvGain: { value: kind.hueCurvGain },
    uTuftRootDark: { value: kind.tuftRootDark },
    uCarpetRootDark: { value: kind.carpetRootDark },
    uSeedTipFrom: { value: kind.seedTipFrom },
    uGroundPull: { value: kind.groundPull },
    // the soil pull targets the same tinted floor the ground shader paints
    uSoilTint: { value: SPLAT_V1.render.grassGroundTint },
    uColourGain: { value: kind.colourGain }
  };
}

/** lib/meadow.glsl: the floor palette and straw share. GRASS_V1-level (the
 * floor is not a blade property) and identical to the ground material's. */
function meadowUniforms(): Bag {
  const m = GRASS_V1.meadow;
  return {
    uMeadowLush: { value: rgb(m.lushColour) },
    uMeadowStraw: { value: rgb(m.strawColour) },
    uMeadowThatch: { value: rgb(m.thatchColour) },
    uMeadow: { value: new THREE.Vector4(m.strawCap, m.patchGain, m.thatchMix, m.value) },
    uStrawShare: { value: v2(habitatGrass().strawShare) },
    uFloorBladeGain: { value: GRASS_V1.floorBladeGain }
  };
}

/** grass.frag.glsl: value along the blade, translucency, tip dissolve. */
function fragmentUniforms(kind: GrassKindTuning): Bag {
  /* RL1.7 CP1.7: the sward's two ambient depths. Real mode takes them from `REAL_V1.sward`
   * (a deeper root hole, and a weaker pull of a blade's ambient toward the sky, so the
   * interior of the sward reads as a volume); live keeps the kind's own `rootAo` and the
   * config's `bladeAmbientUp`, which are the numbers the shader carried as literals.
   * `?rk=SWARD` restores them - these are VALUES, so the define alone cannot kill them. */
  const sward = realGroupArmed('SWARD');
  return {
    uRootShade: { value: kind.rootShade },
    uTipShade: { value: kind.tipShade },
    uMidribGain: { value: kind.midribGain },
    uFoldScale: syncBladeLook().uFoldScale,
    uBladeEdge: { value: kind.bladeEdgeShade },
    uRootAo: { value: sward ? REAL_V1.grass.light.cavity.rootAo : kind.rootAo },
    uAmbUp: { value: sward ? REAL_V1.grass.light.cavity.ambientUpBias : GRASS_V1.bladeAmbientUp },
    uTranslucency: { value: kind.translucency },
    uSpecular: { value: kind.specular },
    uTipFade: { value: v2(kind.tipFade) }
  };
}

/** lib/macro.glsl: the ground's macro colour field (same rows the ground uses)
 * plus the bake singletons (macroTexture.ts) the vertex reads. */
export function macroUniforms(): Bag {
  return {
    uMacro: {
      value: new THREE.Vector3(SPLAT_V1.render.macroSwing, SPLAT_V1.render.macroPeriodM, SPLAT_V1.render.macroPeriod2M)
    },
    uDryRamp: { value: v2(GRASS_V1.dryRamp) },
    uMacroTex,
    uMacroTexCfg,
    uMacroBakeM
  };
}

/** Every per-kind uniform, on top of the shared light rig U. */
export function kindUniforms(kind: GrassKindTuning, isMoss: boolean): Bag {
  return {
    ...U,
    // CP1.9s: the sky-visibility map, read in the VERTEX stage per blade
    // (grass/bladeSkyAo.glsl). Singletons owned by render/shadow/horizonBake.ts.
    uHorizonA,
    uHorizonB,
    uHorizon,
    uSkyAo,
    ...placementUniforms(kind),
    ...groundUniforms(kind, isMoss),
    ...heightUniforms(kind),
    ...widthUniforms(kind),
    ...frameAndVertexUniforms(kind, isMoss),
    ...colourUniforms(kind),
    ...meadowUniforms(),
    ...fragmentUniforms(kind)
  };
}
