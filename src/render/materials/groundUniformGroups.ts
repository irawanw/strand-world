/* groundUniformGroups.ts - the ground uniform bag split by what the knobs
 * steer: the macro surface response, the near-detail scales, the meadow
 * palette and the moss field.
 * Purpose: one place per concept, so tuning the triplanar response and tuning
 * the moss colours never touch the same file region. groundUniforms.ts owns
 * the assembly, the layer-count assertion and the GroundUniforms type.
 * Inputs: the live SPLAT_V1 config (the GUI edits these objects; every value
 * here is read at material-build time, never per frame).
 * Outputs: plain `{ value }` records; the assembly spreads them into one bag.
 * Invariants: field names are the uniform names in shaders/lib/splat.glsl and
 * lib/ground.glsl - renaming one here without the GLSL twin silently stops
 * the sync (three warns, never throws).
 * How to change safely: add the uniform to the group AND the shader that
 * declares it; new groups go here, not in groundUniforms.ts. */
import * as THREE from 'three';
import { labGroundSoftenValue } from '../terrain/labGroundSoften';
import { GRASS_V1 } from '../../config/grass';
import { GRASS_STANDIN_LIVE, GRASS_STANDIN_REAL, type StandInTuning } from '../../config/grass/standIn';
import { layoutParams } from '../grass/grassLayout';
import { standInNoise } from './noiseTex';
import { MAT_LAYER } from '../../config/materials';
import { MATERIAL_SLICE_IDS } from '../../config/materialVariants';
import { LOD_V1 } from '../../config/terrain';
import { GROUND_A, GROUND_C, GROUND_FAR_SCALE } from '../terrain/cutsUniform';
import { perfLook } from '../../config/perfLook';
import { COVER_V1 } from '../../config/grass/coverArm';
import { REAL_V1 } from '../../config/realism';
import { realGroupArmed } from '../shared/realDefines';
import { TILE_M } from '../../world/materials/mossTipsTile';
import { uHorizon, uHorizonA, uHorizonB, uSkyAo } from '../shadow/horizonBake';
import { uMacroBakeM, uMacroTex, uMacroTexCfg } from './macroTexture';
import type { SplatConfig } from '../../config/splatTypes';
import type { SplatTableGpu } from '../../world/materials/splatTable';

type RenderCfg = SplatConfig['render'];

const TEX_NEAR = { value: new THREE.Vector2() };

/** Copy perfLook into the ground-detail uniform, shared by reference with every
 * ground material so the debug panel's `image` knob reaches them live. */
export function syncGroundDetail(): typeof TEX_NEAR {
  TEX_NEAR.value.set(perfLook.groundDetailM, COVER_V1.coverThresh);
  return TEX_NEAR;
}

/** R3 CP3.2: `uFloor` = (thatchMix, floorAoK), the thatch floor under the sward
 * (`config/ground/floor.ts`, `ground/groundGrassFloor.glsl`). The identity `(0, 0)` on a
 * live page AND on a `?rk=GROUND` page: the define removes the term, and a value arm that
 * kept the real numbers would leave a half-killed look, which is the trap `realGroupArmed`
 * exists to close (docs/realism/README.md 5, the CP1.7 rule). */
export function floorUniformValue(): THREE.Vector2 {
  const armed = realGroupArmed('GROUND');
  const f = REAL_V1.ground.floor;
  return new THREE.Vector2(armed ? f.thatchMix : 0, armed ? f.floorAoK : 0);
}

/** Triplanar blend, warp, ragged edge, biome drift, field gates: the MACRO
 * surface response (lib/ground.glsl's `groundUv` + `splatWeights` inputs). */
export function surfaceUniforms(cfg: SplatConfig, r: RenderCfg, t: SplatTableGpu) {
  return {
    uSplatFloor: { value: t.floor },
    uGroundA: { value: GROUND_A },
    uGroundB: {
      value: new THREE.Vector4(
        r.triplanarDeg,
        r.triplanarRampDeg,
        r.triplanarMaxM,
        r.triplanarFadeM
      )
    },
    uGroundC: { value: GROUND_C },
    uFarScale: GROUND_FAR_SCALE,
    // ground texture near-only (?gDetailM): fade to the stored mean across
    // (D, 2D) on grass-covered pixels only (config/perfLook.ts, cover gate
    // from config/grass/coverArm.ts). D = 0 leaves the fade off.
    uTexNear: syncGroundDetail(),
    uWarpA: { value: new THREE.Vector2(cfg.warp.slopeDeg, cfg.warp.heightM) },
    uRagged: {
      value: new THREE.Vector4(
        cfg.ragged.slopeDeg,
        cfg.ragged.heightM,
        cfg.ragged.curvature,
        cfg.ragged.moisture
      )
    },
    uRaggedP: { value: new THREE.Vector2(cfg.ragged.nearM, cfg.ragged.farM) },
    uBiome: {
      value: new THREE.Vector3(
        cfg.warp.biomeShift,
        cfg.warp.biomeWavelengthM,
        cfg.warp.biomeWavelength2M
      )
    },
    uForestSlope: {
      value: new THREE.Vector2(
        cfg.fields.forestSlopeCutDeg,
        cfg.fields.forestSlopeRampDeg
      )
    },
    uFieldInv: { value: 1 / LOD_V1.worldSizeM }
  };
}

/** Anti-repeat hex, micro-detail, the dry macro field and the grass floor
 * tint: the NEAR scales (lib/ground.glsl's `groundUv` cell step + micro
 * normal) plus the `?turf=0` A/B flag terrainSystem writes. */
/** CP2.5c (docs/realism/R2_grass.md): the ground's canopy stand-in has ONE code path and
 * two value sets - the real arm reads GRASS_STANDIN_REAL, live reads GRASS_STANDIN_LIVE.
 * `?rk=STANDIN` pins cover to 1 in the shader, so the values stop mattering there. */
function standIn(): StandInTuning {
  return realGroupArmed('STANDIN') ? GRASS_STANDIN_REAL : GRASS_STANDIN_LIVE;
}

export function detailUniforms(r: RenderCfg) {
  return {
    uHexA: {
      value: new THREE.Vector3(r.hexRotStrength, r.hexCellTiles, r.hexWeightExp)
    },
    uHexB: { value: new THREE.Vector3(r.hexNearM, r.hexRampM, r.microGrainM) },
    uHexC: { value: new THREE.Vector2(r.triHexMaxM, r.triHexRampM) },
    uVarJitter: { value: r.variantEdgeJitter },
    uMicro: {
      value: new THREE.Vector4(
        r.microGrain,
        r.microNormalMix,
        r.microFadeInM,
        r.microFadeOutM
      )
    },
    uMacro: {
      value: new THREE.Vector3(r.macroSwing, r.macroPeriodM, r.macroPeriod2M)
    },
    // The boot bake of this very field (macroTexture.ts owns these
    // singletons; every bag shares the SAME objects, so one bake updates all)
    uMacroTex,
    uMacroTexCfg,
    uHorizonA,
    uHorizonB,
    uHorizon,
    uSkyAo,
    uMacroBakeM,
    uGrassGroundTint: { value: r.grassGroundTint },
    uLabGround: { value: labGroundSoftenValue() },
    uLushColour: { value: new THREE.Color(...GRASS_V1.grass.lushColour) },
    uStrawColour: { value: new THREE.Color(...GRASS_V1.grass.strawColour) },
    uFieldScaleM: { value: GRASS_V1.grass.fieldScaleM },
    uDryFieldMax: { value: GRASS_V1.grass.dryFieldMax },
    uCanopyAo: { value: r.canopyAo },
    uFloorShadeK: { value: r.floorShadeK },
    uFloorShadeRamp: { value: r.floorShadeRamp },
    uFloorShadeBand: { value: new THREE.Vector2(...r.floorShadeBand) },
    uTriTopFloor: { value: r.triplanarTopFloor },
    /* RL1.7 CP1.7: the cavity floor under a closed sward (ground/groundGrassFloor.glsl).
     * 1 = off, which is what a live page and a `?rk=SWARD` page get - the shader term is
     * compiled out there anyway, so this value only ever matters with `REAL_SWARD` on. */
    uFloorDark: { value: realGroupArmed('SWARD') ? REAL_V1.grass.light.cavity.floorDark : 1 },
    /* R3 CP3.2: the thatch floor under the sward (config/ground/floor.ts). (0,0) on a live
     * page AND on a `?rk=GROUND` one, so the kill arm is the pre-CP3.2 plate, not half a
     * look - the value half of the arm is `floorUniformValue()`, the define half is REAL_GROUND. */
    uFloor: { value: floorUniformValue() },
    /* CP2.5c: the BLADE kind's own layout triple (r0, farM, fadeM) - the same numbers
     * grassKindUniforms.ts/grassSystem.ts hand the blades from layoutParams(kind) - so the
     * fade the ground believes is the fade the blades actually stop drawing by
     * (lib/bladeCover.glsl). Unwired would read 0 and mean "blades cover it" (identity). */
    uBladeCover: {
      value: new THREE.Vector3(
        layoutParams(GRASS_V1.grass).r0, GRASS_V1.grass.farM, GRASS_V1.grass.fadeM
      )
    },
    uStandInLift: { value: new THREE.Vector2(standIn().liftK, standIn().wrap) },
    uStandInTint: { value: new THREE.Vector3(...standIn().tint) },
    /* RL2.5c-3: the mottle the ground wears past the blades. ONE shared tile for every
     * terrain material (noiseTex.ts bakes it once, on first use here); 0 = off, and live
     * ships weaker than real because live has no cavity to match. */
    uNoiseTex: { value: standInNoise() },
    uStandInMott: { value: standIn().mott },
    uMossUnderFade: { value: new THREE.Vector2(...r.mossUnderFadeM) },
    uFieldDens: { value: new THREE.Vector2(...GRASS_V1.grass.fieldDens) },
    // `?turf=0` A/B - terrainSystem writes 0 here; 1 = C2 turf on.
    uTurfOn: { value: 1 }
  };
}

/** The meadow palette + straw share (lib/meadow.glsl's `meadowBase` inputs).
 * AMENDMENT 2: the under-grass floor AND the grass.vert soil read these SAME
 * values (grassMaterial.ts mirrors them) - never re-add a floor colour
 * elsewhere. The straw share is the blade-mean input; calibrate the gain ONCE
 * (the floor IS the blade mean). */
export function meadowUniforms() {
  return {
    uMeadowLush: { value: new THREE.Color(...GRASS_V1.meadow.lushColour) },
    uMeadowStraw: { value: new THREE.Color(...GRASS_V1.meadow.strawColour) },
    uMeadowThatch: { value: new THREE.Color(...GRASS_V1.meadow.thatchColour) },
    uMeadow: {
      value: new THREE.Vector4(
        GRASS_V1.meadow.strawCap,
        GRASS_V1.meadow.patchGain,
        GRASS_V1.meadow.thatchMix,
        GRASS_V1.meadow.value
      )
    },
    uStrawShare: { value: new THREE.Vector2(...GRASS_V1.strawShare) },
    uFloorBladeGain: { value: GRASS_V1.floorBladeGain },
    // the dryness ramp of the same field (lib/meadow.glsl bladeMeanCol twin)
    uDryRamp: { value: new THREE.Vector2(...GRASS_V1.dryRamp) }
  };
}

/** The moss field: cushion gain/bump, dry/wet colour, the baked photo scans
 * and the layer indices the moss mask reads. (slice, tileM, avgLum, enabled):
 * both scans feed ONLY their luminance (the moss mat and the gap turf tint);
 * a missing slice (indexOf -1) sets enabled=0 and the shader keeps the
 * procedural path. The gate (moss) and the shade (turf) are review-fixed
 * constants in lib/ground.glsl. */
export function mossUniforms(r: RenderCfg) {
  return {
    uMoss: {
      value: new THREE.Vector4(
        r.mossGround.gain,
        r.mossGround.bumpAmp,
        r.mossGround.lumpM,
        r.mossGround.grainM
      )
    },
    uMossTipsInv: { value: 1 / TILE_M },
    uMossDry: { value: new THREE.Color(...r.mossGround.dryColour) },
    uMossWet: { value: new THREE.Color(...r.mossGround.wetColour) },
    uMossRough: { value: r.mossGround.roughness },
    uMossHollowDark: { value: r.mossGround.hollowDark },
    uMossRock: {
      value: new THREE.Vector3(
        MAT_LAYER.rock,
        MAT_LAYER.cliff_rock,
        MAT_LAYER.gravel
      )
    },
    uMossGrass: { value: MAT_LAYER.grass_ground },
    uMossSand: { value: MAT_LAYER.sand },
    uMossForest: { value: MAT_LAYER.forest_floor }, // moss bias +0.03
    uMossPhoto: {
      value: new THREE.Vector4(
        Math.max(0, MATERIAL_SLICE_IDS.indexOf('v_aerial_grass_rock')),
        r.mossGround.photoTileM,
        r.mossGround.photoAvgLum,
        MATERIAL_SLICE_IDS.indexOf('v_aerial_grass_rock') >= 0 ? 1 : 0
      )
    },
    uTurfPhoto: {
      value: new THREE.Vector4(
        Math.max(0, MATERIAL_SLICE_IDS.indexOf('v_grass_ground')),
        r.turfPhotoTileM,
        r.turfPhotoAvgLum,
        MATERIAL_SLICE_IDS.indexOf('v_grass_ground') >= 0 ? 1 : 0
      )
    }
  };
}
