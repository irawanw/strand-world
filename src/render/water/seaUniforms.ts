/* seaUniforms.ts - the sea surface material's uniform bag, built once.
 *
 * Purpose: waterSurface.ts owns the sea system; this is its private uniform
 * object (moved out of the 484-line closure in R11, docs/REFACTOR_HANDOFF.md 4).
 * The light/sky/fog/sea slots arrive by spreading U; only the sea's own knobs
 * are declared here. syncSeaConfig.ts (./seaConfigSync.ts) writes them each
 * frame; the ping-ponged cascade samplers are re-pointed by the surface step.
 * Inputs: the live handles whose textures/uniform objects this bag points AT
 * (the same objects, not copies - the pass and the sampler cannot disagree
 * about which texture is current).
 * Outputs: one object spread straight into THREE.ShaderMaterial.uniforms.
 * Invariants: field names are the uniform names in shaders/water.frag.glsl and
 * water.vert.glsl; `npx vitest run src/render/materials/shaderUniforms.test.ts`
 * catches a uniform nobody sets. Keep the depth/worldDepth/buffers spreads -
 * they publish the same `{value}` objects those modules write.
 * How to change safely: a new uniform goes here AND in syncSeaConfig.ts (if
 * GUI-live) AND in the shader; gate with the golden tool. */
import * as THREE from 'three';
import { WATER_V1 } from '../../config/water';
import { WIND_V1 } from '../../config/wind';
import { U } from '../shared/uniforms';
import { cellStep, TAIL_STEP } from '../../third_party/ultra-water/OceanSurface';
import { urlParam } from '../../core/urlQuery';

/** `?seacut=<bits>` - the stage-cost mask (water.frag.glsl `uSeaCut`). Debug only:
 * 0 on every live URL. Bits: 1 sky+cloud, 2 glint, 4 foam, 8 refraction sample,
 * 16 planar mirror, 32 the whole surface. */
function seaCutArm(): number {
  const v = Number.parseInt(urlParam('seacut') ?? '', 10);
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}
import type { DepthMap } from './depthMap';
import type { OceanSimHandle } from './oceanSim';
import type { SeaBuffers } from './sceneBuffers';
import type { WorldDepth } from './worldDepth';

export interface SeaUniformInputs {
  sim: OceanSimHandle;
  depth: DepthMap;
  worldDepth: WorldDepth;
  buffers: SeaBuffers;
  foamTex: THREE.Texture;
  /** Ring angular density of the fine grid (URL `?angular=`, reference 384). */
  angular: number;
  /** Where the geometry's fine ladder stops and the coarse tail starts.
   * Constant for the session: baked into the vertices at build time. */
  waveOuterM: number;
}

export function createSeaUniforms(i: SeaUniformInputs) {
  return {
    ...U,
    // The grid: the ring pitch in radians (the band-limit's input) and the
    // camera-height scale on the ring radii. Both are written in the step.
    uGridScale: { value: 1 },
    uCellStep: { value: cellStep(i.angular) },
    // The shader's band-limit must switch to `uTailStep` past `uWaveOuterM` or
    // the far sea is shaded with waves finer than the grid that carries them.
    uWaveOuterM: { value: i.waveOuterM },
    uTailStep: { value: TAIL_STEP },
    // The three displacement cascades (the capillary one is slopes-only by
    // construction). Ping-ponged by OceanSim, so re-pointed every frame.
    uDisp0: { value: i.sim.displacement[0] },
    uDisp1: { value: i.sim.displacement[1] },
    uDisp2: { value: i.sim.displacement[2] },
    // Shallow-water weights (config/water.ts): x = depth where the swell is full,
    // y = chop strength left in the shallows.
    uWaveDamp: {
      value: new THREE.Vector2(WATER_V1.waveDamp.swellFullDepthM, WATER_V1.waveDamp.chopShallow)
    },
    // The CPU-baked depth window; these uniforms are published together with
    // their own bytes by ./depthMap.ts, and the coarse whole-world depth by
    // ./worldDepth.ts with its extent.
    ...i.depth.uniforms,
    ...i.worldDepth.uniforms,
    uFresnel0: { value: WATER_V1.fresnel0 },
    uWindRefMps: { value: WIND_V1.speedMps }, // what the gust scale means: 6 m/s
    // The four cascade slope textures. OceanSim swaps the RenderTargets on every
    // update, so these values are re-pointed each frame; the textures themselves
    // (and their mip chains) are allocated once.
    uSlope0: { value: i.sim.slope[0] },
    uSlope1: { value: i.sim.slope[1] },
    uSlope2: { value: i.sim.slope[2] },
    uSlope3: { value: i.sim.slope[3] },
    uLength: { value: i.sim.lengths },
    uGustSteep: { value: WATER_V1.fft.gustSteep },
    uMssBase: { value: WATER_V1.fft.mssBase },
    uMssPerMps: { value: WATER_V1.fft.mssPerMps },
    uMssFloor: { value: WATER_V1.fft.mssFloor },
    uSpecClamp: { value: WATER_V1.specClamp },
    uRoughSkyMix: { value: WATER_V1.roughSkyMix },
    // --- the interface ----------------------------------------------------------
    // These ARE the uniform objects sceneBuffers writes.
    ...i.buffers.uniforms,
    uFoamTex: { value: i.foamTex },
    uAbsorption: { value: new THREE.Vector3() },
    uScatterColor: { value: new THREE.Vector3() },
    uFoamTint: { value: new THREE.Vector3() },
    uSSS: { value: new THREE.Vector4() },
    uFoam: { value: new THREE.Vector4() },
    uSurface: { value: new THREE.Vector3() },
    uGlint: { value: WATER_V1.glint },
    uDebug: { value: WATER_V1.debug },
    uTanHalfFov: { value: 1 },
    uSeaCut: { value: seaCutArm() },
    // "the pass drew this frame": a target nobody wrote still holds LAST frame's sea,
    // so each term of the interface is gated on its own flag instead of trusting the
    // texture binding.
    uRefractOn: { value: 0 },
    uReflOn: { value: 0 },
    // Planar mirror row order: WebGPU's render-target row 0 is the TOP row,
    // GL's is the bottom. One backend constant, set once by the water system.
    uReflFlipV: { value: 0 }
  };
}

export type SeaUniforms = ReturnType<typeof createSeaUniforms>;
