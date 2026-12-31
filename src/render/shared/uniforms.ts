/* uniforms.ts - the ONE shared uniform object: the values and their stand-ins.
 * Purpose: every ShaderMaterial spreads `{ ...U, ...own }`, so a uniform lives
 * in exactly one place. `render/light.ts` writes U once per frame and the sky
 * dome, the terrain, the water and the clouds all read the same
 * THREE.Uniform instances - a material can never shade under a different sky
 * than the dome drew, and a float uniform costs no per-object copying.
 * Inputs: written by render/light.ts (sun/key/sky/fog/exposure) and by the
 * systems named beside each slot in uniformTypes.ts.
 * Outputs: `U` (the module singleton the renderer uses) and
 * `createSharedUniforms()` for tests, which need an isolated copy.
 * Invariants: never replace a `.value` object (materials and the rig hold the
 * same references - write INTO them: `.value.copy/set`); never add a uniform
 * that a second owner also writes. Names match the .glsl declarations. The
 * builders return FRESH objects - U is built once, tests build their own.
 * How to change safely: a new shared knob goes to uniformTypes.ts first, then
 * the shader declares it and the matching builder here gets its stand-in.
 * Guide names: `uKeyDir`/`uKeyColor` are the guide's uSunDir-as-light /
 * uSunColor slots - the key is the MOON at night, so the name says key, not sun.
 * `uExposure` is the tone-mapping exposure App pushes into the renderer (our
 * chain tone-maps in the renderer, so no shader reads it). */
import * as THREE from 'three';
import { TRAIL_MAX } from '../../world/habitat/trail';
import { LIGHT_V1 } from '../../config/lighting';
import { GRASS_V1 } from '../../config/grass';
import { WATER_V1 } from '../../config/water';
import { CLOUD_V1 } from '../../config/clouds';
import { SKY_V1 } from '../../config/sky';
import { SCATTER_V1 } from '../../config/scatter';
import { RAIN_V1 } from '../../config/rain';
import { REAL_V1 } from '../../config/realism';
import { createFallbackArrays, layerMeans } from '../materials/materialArrays';
import { createFieldStandIn } from '../materials/fieldTexture';
import { MAT_SLICE_MAX, identityVariants, zeroTrailScans } from '../../config/materialVariants';
import type { SharedUniforms } from './uniformTypes';
import { cardUniforms } from './cardUniforms';
import { configureBakedTile } from './dataTexture';

/** Placeholder so a sampler uniform is never null before cloudSystem.init()
 * binds the real field (an unbound sampler reads black and is a WebGL warning). */
/** 1x1 DEPTH stand-in for a shadow cascade. The terrain and grass node graphs decide
 *  at COMPILE time whether a texture takes a compare sampler, and systemsWebGpu
 *  builds the grass material before the shadow system installs its real maps - so a
 *  white RGBA placeholder left the grass shader calling textureSampleCompare on a
 *  sampler that was never emitted (P3: 'unresolved value nodeUniform26_sampler'). The
 *  stub carries the same compareFunction/filters the shadow system uses. */
function depthOne(): THREE.DepthTexture {
  const t = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  t.compareFunction = THREE.LessEqualCompare;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  // A STANDALONE depth texture is allocated with the renderer's current MSAA
  // (WebGPUUtils.getTextureSampleData: no renderTarget -> currentSamples), which turns
  // it into texture_depth_multisampled_2d - unusable with a compare sampler. Hanging it
  // on a 1x1 target pins samples = 0, so the stub allocates exactly like a real
  // cascade. The target is kept alive on the texture.
  const rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, stencilBuffer: false, depthTexture: t });
  (t as unknown as { __stubTarget?: THREE.WebGLRenderTarget }).__stubTarget = rt;
  return t;
}

function oneByOne(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** 1x1 R16F open-ocean depth stand-in (40 m, the DEEP_M promise) for the shared
 * world-depth slot before render/water/worldDepth.ts publishes its bake. */
function deepDepthOne(): THREE.DataTexture {
  const t = new THREE.DataTexture(
    new Uint16Array([THREE.DataUtils.toHalfFloat(40)]), 1, 1, THREE.RedFormat, THREE.HalfFloatType
  );
  return configureBakedTile(t);
}

/** The "no mask here" stand-in: R8 1x1 ZERO. The forb mask multiplies a
 * shortening factor, so white (oneByOne) would mow the whole world; black
 * means "full-height sward" everywhere until forbSystem binds its window. */
function zeroOneByOne(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat);
  // linear, not the DataTexture default: one texel reads the same, and a nearest texture first read
  // inside a TSL If() of a vertex stage leaks its textureDimensions line into the fragment (three r186)
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The blade albedo strip's stand-in (CP2.3 R2): RGBA 1x1 (128, 0, 0, 255) = luminance
 * gain 1 (R stores the gain HALVED, so identity is 128 and not 255), browned-tip mask
 * 0, root-yellow mask 0. White (oneByOne) would be WRONG twice over: its green channel
 * is a tip mask, so a 1x1 white texel browns every tip, and its R would double the
 * blade's colour. */
function stripStandIn(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([128, 0, 0, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** The "no coast here" stand-in for one shore slot. `shoreField` picks the
 * (height, sdf, dsdf) sentinel (-60 m, 10 km, 0, 0) or the (tau, dir, shoal) one (all
 * zero), i.e. exactly the values shaders/lib/shore.glsl's gates read as "no breakers, no
 * swash", and the same ones it returns for a point outside the window. Until the first
 * bake arrives - and for every window with no land in it - the shore uniforms point here;
 * a 1x1 white texture would instead put a bullseye of breakers around every point on
 * earth, because its sdf would be 1 m. */
export function createNoCoastTexture(shoreField: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(
    new Float32Array(shoreField ? [-60, 1e4, 0, 0] : [0, 0, 0, 0]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  return configureBakedTile(t);
}

/** Time, the reveal window, sun/key/sky and the fog, seeded from their configs. */
function buildSkyLight(): Pick<
  SharedUniforms,
  | 'uTime' | 'uRevealS' | 'uRealMacro' | 'uSunDir' | 'uKeyDir' | 'uKeyColor' | 'uSkyColor' | 'uGroundColor'
  | 'uSkyParams' | 'uSkyTune' | 'uSkyMoon' | 'uOffMask' | 'uWg2Ab' | 'uStageMask' | 'uFlatPast'
  | 'uFogDensity' | 'uFogHeight' | 'uFogBank' | 'uFogCloudMean' | 'uExposure' | 'uDay' | 'uNight'
> {
  return {
    uTime: { value: 0 },
    uRevealS: { value: SCATTER_V1.revealS },
    uRealMacro: { value: 0 }, // R0.4: standing at boot; the player system eases it each frame.
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
    uKeyColor: { value: new THREE.Color(1, 1, 1) },
    uSkyColor: { value: new THREE.Color(0.5, 0.5, 0.5) },
    uGroundColor: { value: new THREE.Color(0.2, 0.2, 0.2) },
    uSkyParams: { value: new THREE.Vector4(SKY_V1.turbidity, SKY_V1.rayleigh, SKY_V1.mieCoefficient, SKY_V1.mieDirectionalG) },
    uSkyTune: { value: new THREE.Vector4(SKY_V1.sunBrightness, SKY_V1.skyExposure, SKY_V1.nightAmount, SKY_V1.starAmount) },
    uSkyMoon: { value: SKY_V1.moonAmount },
    uOffMask: { value: 0 },
    uWg2Ab: { value: 0 },
    uStageMask: { value: 0 },
    uFlatPast: { value: 0 },
    uFogDensity: { value: LIGHT_V1.fogDensity },
    uFogHeight: { value: new THREE.Vector2(LIGHT_V1.fogBaseY, LIGHT_V1.fogHeightScaleM) },
    uFogBank: { value: 0 },
    // RL2.11d: the fog colour reads the sheet's low-pass mean by default.
    uFogCloudMean: { value: 1 },
    uExposure: { value: 1 },
    uDay: { value: 1 },
    uNight: { value: 0 }
  };
}

/** The sea, the shore field, the caustic net and the swell, seeded from
 * WATER_V1; every sampler starts at the "no coast here" stand-in. */
function buildSea(): Pick<
  SharedUniforms,
  | 'uSeaLevel' | 'uWaterDeep' | 'uWaterAbsorb' | 'uBedLight'
  | 'uShoreA' | 'uShoreB' | 'uShoreC'
  | 'uShore' | 'uShorePrev' | 'uTravel' | 'uTravelPrev' | 'uShoreAll'
  | 'uShoreCentre' | 'uShorePrevCentre' | 'uShoreExtent' | 'uShoreFade'
  | 'uCaustics' | 'uCausticsDeep' | 'uCausticGain' | 'uShoreWave' | 'uSwellDir'
  | 'uWorldDepthTex' | 'uWorldDepthExtent'
  | 'uSandDesat' | 'uSandWidth' | 'uShoreLod' | 'uSandGate'
> {
  return {
    uSeaLevel: { value: WATER_V1.seaLevelM },
    uWaterDeep: { value: new THREE.Color(WATER_V1.deepColor) },
    uWaterAbsorb: { value: WATER_V1.underwaterAbsorb },
    uBedLight: { value: WATER_V1.bedLight },
    uShoreA: {
      value: new THREE.Vector4(
        WATER_V1.shore.sandFootM,
        WATER_V1.shore.sandTopM,
        WATER_V1.shore.slopeFoot,
        WATER_V1.shore.slopeTop
      )
    },
    uShoreB: {
      value: new THREE.Vector4(
        WATER_V1.shore.wetDepthM,
        WATER_V1.shore.wetAlbedo,
        WATER_V1.shore.wetRough,
        WATER_V1.shore.filmRough
      )
    },
    uShoreC: {
      value: new THREE.Vector4(
        WATER_V1.shore.foamStrength,
        WATER_V1.shore.foamMaxM,
        WATER_V1.shore.sandEdgeJitterM,
        WATER_V1.shore.wetSheen
      )
    },
    uShore: { value: createNoCoastTexture(true) },
    uShorePrev: { value: createNoCoastTexture(true) },
    uTravel: { value: createNoCoastTexture(false) },
    uTravelPrev: { value: createNoCoastTexture(false) },
    // the WebGPU-only SHORE_ARRAY branch of lib/shore.glsl reads one
    // 4-layer array. WebGL does not compile that branch; this key exists only so the
    // uniform-coverage guard sees a provider for the same include tree both arms share.
    uShoreAll: { value: new THREE.DataArrayTexture(new Float32Array([-60, 1e4, 0, 0]), 1, 1, 1) },
    uShoreCentre: { value: new THREE.Vector2(0, 0) },
    uShorePrevCentre: { value: new THREE.Vector2(0, 0) },
    uShoreExtent: { value: WATER_V1.shoreMap.extentM },
    uShoreFade: { value: 0 },
    uCaustics: { value: oneByOne() },
    uCausticsDeep: { value: oneByOne() },
    uCausticGain: { value: WATER_V1.caustics.gain },
    uShoreWave: {
      value: new THREE.Vector4(
        WATER_V1.shoreWave.amplitudeM,
        WATER_V1.shoreWave.wavelengthM,
        WATER_V1.shoreWave.speed,
        WATER_V1.shoreWave.steepness
      )
    },
    uSwellDir: { value: new THREE.Vector2(1, 0) },
    uWorldDepthTex: { value: deepDepthOne() },
    uWorldDepthExtent: { value: WATER_V1.worldDepth.extentM },
    uSandDesat: { value: WATER_V1.shore.sandDesat },
    uSandWidth: {
      value: new THREE.Vector2(WATER_V1.shore.sandWidthM, WATER_V1.shore.sandWidthFadeM)
    },
    uShoreLod: {
      value: new THREE.Vector2(WATER_V1.shore.lodClampFromM, WATER_V1.shore.lodClampToM)
    },
    uSandGate: {
      value: new THREE.Vector2(WATER_V1.shore.sandGateFoot, WATER_V1.shore.sandGateTop)
    }
  };
}

/** Wind, cloud sheet, rain, snow and lightning: everything the weather
 * systems write, at their "off" values. */
function buildWeather(): Pick<
  SharedUniforms,
  | 'uWindDir' | 'uWindSpeed' | 'uGust'
  | 'uCloudTex' | 'uCloudLabTex' | 'uCloudLabOn' | 'uCloudScreenOn'
  | 'uCloudShape' | 'uCloudGeom' | 'uCloudLow' | 'uCloudLit'
  | 'uCloudAmbient' | 'uCloudShadow' | 'uCloudMacro'
  | 'uRainAmount' | 'uWet' | 'uWetDarken' | 'uRainRings' | 'uRainRingAmp'
  | 'uSnow' | 'uLightning'
> {
  return {
    uWindDir: { value: new THREE.Vector2(1, 0) },
    uWindSpeed: { value: 0 },
    uGust: { value: 0 },
    uCloudTex: { value: oneByOne() },
    uCloudLabTex: { value: zeroOneByOne() },
    uCloudLabOn: { value: 0 },
    uCloudScreenOn: { value: 0 },
    uCloudShape: {
      value: new THREE.Vector4(CLOUD_V1.cover, CLOUD_V1.density, CLOUD_V1.edgeSoftness, CLOUD_V1.hazeM)
    },
    uCloudGeom: {
      value: new THREE.Vector4(CLOUD_V1.baseYm, CLOUD_V1.thicknessM, CLOUD_V1.scaleM, CLOUD_V1.hgG)
    },
    uCloudLow: {
      value: new THREE.Vector4(
        CLOUD_V1.lowBaseYm,
        CLOUD_V1.lowThicknessM,
        CLOUD_V1.lowCover,
        CLOUD_V1.lowDensity
      )
    },
    uCloudLit: { value: new THREE.Color(0, 0, 0) },
    uCloudAmbient: { value: new THREE.Color(0, 0, 0) },
    uCloudShadow: { value: CLOUD_V1.shadowStrength },
    uCloudMacro: {
      value: new THREE.Vector3(CLOUD_V1.macroScale, CLOUD_V1.macroWarp, CLOUD_V1.macroCover)
    },
    uRainAmount: { value: 0 },
    uWet: { value: 0 },
    uWetDarken: { value: RAIN_V1.wetDarken },
    uRainRings: {
      value: new THREE.Vector4(
        RAIN_V1.ringCellM,
        RAIN_V1.ringLifeS,
        RAIN_V1.ringMaxM,
        RAIN_V1.ringWidthM
      )
    },
    uRainRingAmp: { value: 0 },
    uSnow: { value: 0 },
    uLightning: { value: 0 }
  };
}

/** A fresh, isolated copy (tests; the app uses the `U` singleton). */
/** The dirt speck's hex tiling (cell m, rotation rad, offset m, tone gain) and the
 * metres the soil's tone wanders over - its own builder so the shared factory stays a
 * list, not a wall, the same shape as `buildSea` and `buildWeather` above. */
function buildTrailGrain(): Pick<SharedUniforms, 'uTrailGrain' | 'uTrailGrainTone' | 'uTrailScanTint'> {
  return {
    uTrailGrain: { value: new THREE.Vector4() },
    uTrailGrainTone: { value: 0 },
    // P3l: the scan's look (desaturate, lift, far fade m, narrow half m); identity = off.
    uTrailScanTint: { value: new THREE.Vector4(0, 1, 1.0e3, 0) }
  };
}

/** What the walked tread is MADE of: the pebble bodies (darkening, normal tip), the
 * strip's own lit relief (bump height m, feature size m, fade-in m, fade-out m) and
 * the `?tb=` multiplier on that relief. Its own builder for the same reason as
 * `buildTrailGrain` above, and it mirrors `shaders/lib/trailBump.glsl`. Every one of
 * them is the inert value until a composition arms it, so the live field is as before. */
function buildTrailSurface(): Pick<
  SharedUniforms,
  'uTrailPebble' | 'uTrailBump' | 'uTrailBumpK' | 'uTrailSoilK' | 'uTrailBox'
> {
  return {
    uTrailPebble: { value: new THREE.Vector2(0, 0) }, // pebbles as bodies - (stone darkening, normal bump)
    uTrailBump: { value: new THREE.Vector4() }, // relief; all 0 = no relief, the shipped state
    uTrailBumpK: { value: 1 }, // 1 = the composition's own relief, untouched
    uTrailSoilK: { value: 1 }, // 1 = the soil colour fills the tread, what the strip always did
    uTrailBox: { value: new THREE.Vector4() } // (minX,minZ,maxX,maxZ) of the path; zeroed = no box
  };
}

/** The two per-rule-layer scan tables, both flat vec2 arrays in the ground's uniform
 * block: which scans a layer may show, and which scan the walked strip shows. */
function buildSplatTables(): Pick<SharedUniforms, 'uMatVar' | 'uMatTrailScan'> {
  return {
    uMatVar: { value: identityVariants() },
    uMatTrailScan: { value: zeroTrailScans() } // (0, .) everywhere: no strip override
  };
}

/** The sun's shadow cascades (R1 CP1.2). Every OFF value means "no shadow": white maps
 * (nothing occluded), identity light matrices, and uShadowParams.w = 0 so a term that is
 * compiled reads zero strength. The system overwrites all of it in real mode. */
function buildShadow(): Pick<
  SharedUniforms,
  | 'uShadow0' | 'uShadow1' | 'uShadow2'
  | 'uShadowVP0' | 'uShadowVP1' | 'uShadowVP2'
  | 'uShadowSplit' | 'uShadowTexel' | 'uShadowParams' | 'uShadowSizeInv' | 'uEye' | 'uProbeWorld'
> {
  const s = REAL_V1.shadow;
  return {
    uShadow0: { value: depthOne() },
    uShadow1: { value: depthOne() },
    uShadow2: { value: depthOne() },
    uShadowVP0: { value: new THREE.Matrix4() },
    uShadowVP1: { value: new THREE.Matrix4() },
    uShadowVP2: { value: new THREE.Matrix4() },
    uShadowSplit: { value: new THREE.Vector4(s.splitM[0], s.splitM[1], s.splitM[2], s.blendBandM) },
    uShadowTexel: { value: new THREE.Vector3() },
    uShadowParams: { value: new THREE.Vector4() },
    uShadowSizeInv: { value: new THREE.Vector3() },
    uEye: { value: new THREE.Vector3() },
    /** Dev-only (RL1 CP1.3c): written by `__STRAND.shadowProbe()` with the ground point under
     * the screen centre, so terrain debug view 62 projects the CPU's own point in the shader. */
    uProbeWorld: { value: new THREE.Vector3() }
  };
}

/** The ground material pack before materialLibrary publishes: the one 1x1 stand-in for all
 * three slots, the mean colour/roughness measured from it (the zero-fetch far pass reads
 * those), and the identity variant tables (one scan per layer). */
function buildMaterialPack(
  standIn: ReturnType<typeof createFallbackArrays>,
  means: ReturnType<typeof layerMeans>
) {
  return {
    uMatAlbedo: { value: standIn.albedo },
    uMatDetail: { value: standIn.detail },
    uMatSRAO: { value: standIn.srao },
    uMatAvgCol: { value: means.col },
    uMatAvgRough: { value: means.rough },
    // Identity until materialLibrary publishes a pack with variants: one scan per layer.
    ...buildSplatTables(),
    uMatVarGain: { value: Array.from({ length: MAT_SLICE_MAX }, () => new THREE.Vector3(1, 1, 1)) },
    uMatVarBias: { value: Array.from({ length: MAT_SLICE_MAX }, () => new THREE.Vector3(0, 0, 0)) }
  };
}

export function createSharedUniforms(): SharedUniforms {
  // One stand-in for all three material slots: three calls would leak the first.
  const matStandIn = createFallbackArrays('uniform default');
  // Its measured mean, taken once: the far pass reads it before materialLibrary publishes.
  const matMeans = layerMeans(matStandIn);
  return {
    ...buildSkyLight(),
    ...buildSea(),
    ...buildWeather(),
    ...buildShadow(),
    uDebugView: { value: 0 },
    uLitterAtlas: { value: null as THREE.Texture | null }, // CP3.3: filled at boot, real only
    // Pack stand-ins: textures, means, variant tables (materialLibrary overwrites all).
    ...buildMaterialPack(matStandIn, matMeans),
    uField: { value: createFieldStandIn() },
    uForbMask: { value: zeroOneByOne() },
    uForbMaskWin: { value: new THREE.Vector3(0, 0, 32) },
    /** grass height multiplier inside the forb rosette mask (config/grass) */
    uForbTuck: { value: GRASS_V1.forbTuckFrac },
    /* The rock's skirt ring (docs/G13_HABITAT.md 4 H4b): a camera-following 0.5 m/texel window filled from the rock index by render/scatter/
    * rockSkirtMask.ts, because the baked field texture is metres per texel and cannot carry a 1.5 m ring. A 1x1 ZERO mask with two ZERO gains is OFF,
    * and that is the shipped world. */
    uSkirtMask: { value: zeroOneByOne() },
    uSkirtWin: { value: new THREE.Vector3(0, 0, 32) },
    uSkirtRaise: { value: 0 },
    uSkirtSoil: { value: 0 },
    /* R2 CP2.3: the blade albedo strip (256x32: R luminance gain, G browned tip,
     * B yellow root), baked once at boot by render/grass/bladeStripBake.ts. The
     * shipped world reads the identity texel - the bake only runs with `?real=1`
     * and no `?rk=STRIP`, and nothing samples this until CP2.4. */
    uBladeStrip: { value: stripStandIn() }, uStripMean: { value: new THREE.Vector3(1, 0, 0) }, // RL2.13 strip box mean
    uClumpAtlas: { value: oneByOne() },
    uPlumeCard: { value: oneByOne() }, uPlumeMean: { value: new THREE.Color(0, 0, 0) }, // CP2.6 (baked in real mode)
    uClumpAtlasCfg: { value: new THREE.Vector2(0, 0) },
    /* R2 (planner 00:16): the trodden FOOT ring inside the skirt - dirt colour on
     * the ground, sward dipped at the stone. Zero gains and a zero mask are the
     * shipped world. */
    uSkirtDirt: { value: 0 },
    uSkirtDirtTint: { value: new THREE.Vector3(1, 1, 1) },
    uSkirtTuck: { value: 0 },
    uSkirtLean: { value: 0 },
    uSkirtShade: { value: 0 },
    uTrailCount: { value: 0 },
    uTrailSeg: { value: Array.from({ length: TRAIL_MAX }, () => new THREE.Vector4()) },
    /** F0: worn half width at EACH END of a segment (`vertexHalfM`), and the score gap a segment needs to own the frame. */
    uTrailHalfAB: { value: Array.from({ length: TRAIL_MAX }, () => new THREE.Vector2()) },
    uTrailOwnBand: { value: 1 },
    uTrailWidth: { value: new THREE.Vector3(1, 0, 0) },
    uTrailSlots: { value: new THREE.Vector2(-1, -1) },
    uTrailGain: { value: new THREE.Vector2(0, 0) },
    uTrailStyle: { value: new THREE.Vector4() },
    uTrailStyle2: { value: new THREE.Vector4() },
    uTrailStyle4: { value: new THREE.Vector4() },
    uTrailStyle5: { value: new THREE.Vector4() }, // F3f: (bank seed m, oct2 ratio, amp scale m, amp floor)
    uTrailBayNarrowK: { value: 0 }, // F3g: the inward share of the bay
    uTrailKillRampM: { value: 0 }, // F3h: the kill's hard-edge width in metres; 0 = the old ramp
    uTrailGraze: { value: new THREE.Vector3() }, // F3i: (min share, graze width m, wander period m)
    ...buildTrailGrain(),

    uTrailDamp: { value: new THREE.Vector4() }, // F3j: (width m, min share, noise m, dark gain)
    ...buildTrailSurface(), ...cardUniforms, // CP2.9a: uCardCut band + uBakeYawK (shared/cardUniforms.ts)
    uTrailDirtPlateau: { value: 1 }, // core share that counts as FULLY walked for the DIRT row; 1 unarmed, twin `trailCorePlateau`
    uTrailSoil: { value: new THREE.Vector3() }, // F3: the dirt colour (near 1 now, not a replace); (0,0,0) unarmed
    // P3k: the SCANNED TREAD carrier (slice + 1, tile m, colour k, normal k); identity = off.
    uTrailDirtTint: { value: new THREE.Vector4(1, 1, 1, 0) }, // was:     R-F2: the dirt tint, shader only; (1,1,1) = the identity
    uTrailGrass: { value: new THREE.Vector2() }, // F1: (coreKillFrac, edgeShortFrac), 0,0 = identity
    /** R3d/F3: (edgeRagFrac, ragScaleM, gritScaleM); zero unarmed = the clean ribbon. */
    uTrailStyle3: { value: new THREE.Vector3() },
  };
}
/** The renderer's single source of lighting/sky state. */
export const U = createSharedUniforms();
