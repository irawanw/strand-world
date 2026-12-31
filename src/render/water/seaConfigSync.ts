/* seaConfigSync.ts - config -> uniforms for the whole sea, in one call.
 *
 * Purpose: WATER_V1 and WIND_V1 are GUI-live, so every frame starts by copying
 * them into the shared U slots and the sea's private bag (moved out of the
 * waterSurface closure in R11, docs/REFACTOR_HANDOFF.md 4). The U slots are
 * the SHARED part: `terrain.frag`'s underwater branch reads four of them for
 * the bed tint and the other four (`uShore*`) carry the beach/wet/foam bands
 * and the vertex shore clamp, so a GUI edit re-tints the sea and the land
 * together.
 * Inputs: the live handles, the params record the bench/debug panel reads, and
 * the surface's view state (coarse grid, in-range flag, smoothed CPU ms) which
 * this module only READS for the report.
 * Outputs: uniform writes + `params.ocean`/`params.seaMesh` fields. No
 * allocation on the hot path (params.ocean is assigned by reference).
 * Invariants:
 * - Called at construction AND every step: the terrain system updates before
 *   the water one, so frame 1 would otherwise tint the bed with the U defaults.
 * - `U.uWaterAbsorb` is zeroed while the refraction pass is on - one pixel
 *   never gets two absorptions stacked on the same column (that reads as mud).
 * - The shore rows are written even when the sea is disabled, so the `?sea=0`
 *   cost A/B keeps the shore pixel-identical and its delta is the sea's own.
 * How to change safely: the packing orders are the ones documented on the U
 * slots (render/shared/uniforms.ts) and in shaders/water.frag.glsl. The three
 * sections (shared slots, private optics, panel report) stay independent. */
import { WATER_V1 } from '../../config/water';
import { WIND_V1 } from '../../config/wind';
import type { Params } from '../../app/params';
import { U } from '../shared/uniforms';
import type { DepthMap } from './depthMap';
import type { OceanSimHandle } from './oceanSim';
import type { SeaBuffers } from './sceneBuffers';
import type { ShoreMap } from './shoreMap';
import type { SeaUniforms } from './seaUniforms';

const DEG = Math.PI / 180;

export interface SeaViewState {
  /** True while the sea can be on screen at all; owned by the surface. */
  seaInRange: boolean;
  /** 0 fine grid, 1 half-density grid; owned by the surface. */
  coarse: number;
  /** Triangles of each grid, indexed by `coarse`. */
  gridTris: readonly [number, number];
  /** Smoothed CPU wall time of the surface's own update. */
  updateMs: number;
}

export interface SeaConfigDeps {
  u: SeaUniforms;
  sim: OceanSimHandle;
  depth: DepthMap;
  shore: ShoreMap;
  buffers: SeaBuffers;
  params: Params;
  view: SeaViewState;
}

/** The SHARED slots: the terrain's underwater branch reads these too. */
function syncShared(): void {
  U.uSeaLevel.value = WATER_V1.seaLevelM;
  U.uWaterDeep.value.setHex(WATER_V1.deepColor);
  // The depth look lives in water.frag, which attenuates the bed IT sampled.
  // The terrain's own Beer-Lambert only runs in the tier without the pass, so one
  // pixel never gets two absorptions stacked on the same column (that reads as mud).
  U.uWaterAbsorb.value = WATER_V1.refraction.enabled ? 0 : WATER_V1.underwaterAbsorb;
  U.uBedLight.value = WATER_V1.bedLight;
  // The net's strength. Disabled means the pass never draws, and the terrain
  // then mixes nothing (multiplier 1) - a night or `caustics:off` frame is lit flat,
  // exactly like the frame before the net existed.
  U.uCausticGain.value = WATER_V1.caustics.enabled ? WATER_V1.caustics.gain : 0;
  // The shore: packed in the order documented on the slots in
  // render/shared/uniforms.ts. Written here even when `enabled` is false, so the
  // `?sea=0` cost A/B keeps the shore pixel-identical and its delta is the sea's
  // own cost.
  const s = WATER_V1.shore;
  U.uShoreA.value.set(s.sandFootM, s.sandTopM, s.slopeFoot, s.slopeTop);
  U.uShoreB.value.set(s.wetDepthM, s.wetAlbedo, s.wetRough, s.filmRough);
  U.uShoreC.value.set(s.foamStrength, s.foamMaxM, s.sandEdgeJitterM, s.wetSheen);
  // The shore WAVE: the one train the breakers and the swash both run on, and
  // the heading the swell travels toward in the wind's convention (north = -Z, so
  // 90 deg is +X - world/wind.ts `baseDir`), which decides which shores take the sets.
  const sw = WATER_V1.shoreWave;
  U.uShoreWave.value.set(sw.amplitudeM, sw.wavelengthM, sw.speed, sw.steepness);
  const swellRad = WATER_V1.fft.swellDirectionDeg * DEG;
  U.uSwellDir.value.set(Math.sin(swellRad), -Math.cos(swellRad));
  U.uSandDesat.value = s.sandDesat;
  U.uSandWidth.value.set(s.sandWidthM, s.sandWidthFadeM);
  U.uShoreLod.value.set(s.lodClampFromM, s.lodClampToM);
  U.uSandGate.value.set(s.sandGateFoot, s.sandGateTop);
}

/** The sea's private bag: wind coupling and the optics rows. */
function syncOptics(d: SeaConfigDeps): void {
  const { u } = d;
  u.uWaveDamp.value.set(WATER_V1.waveDamp.swellFullDepthM, WATER_V1.waveDamp.chopShallow);
  u.uFresnel0.value = WATER_V1.fresnel0;
  u.uWindRefMps.value = WIND_V1.speedMps; // GUI-live: re-tunes the gust scale
  u.uGustSteep.value = WATER_V1.fft.gustSteep;
  u.uMssBase.value = WATER_V1.fft.mssBase;
  u.uMssPerMps.value = WATER_V1.fft.mssPerMps;
  u.uMssFloor.value = WATER_V1.fft.mssFloor;
  u.uSpecClamp.value = WATER_V1.specClamp;
  u.uRoughSkyMix.value = WATER_V1.roughSkyMix;
  // Optics: the config's water type, sub-surface, foam and roughness knobs,
  // packed in the order shaders/water.frag.glsl documents.
  const o = WATER_V1.optics;
  u.uAbsorption.value.set(o.absorption[0], o.absorption[1], o.absorption[2]);
  u.uScatterColor.value.set(o.scatterColor[0], o.scatterColor[1], o.scatterColor[2]);
  u.uFoamTint.value.set(o.foamTint[0], o.foamTint[1], o.foamTint[2]);
  const ss = WATER_V1.sss;
  u.uSSS.value.set(ss.peak, ss.view, ss.diffuse, 0);
  const fo = WATER_V1.foam;
  u.uFoam.value.set(fo.jacBias, fo.jacScale, fo.contactBandM, fo.brightness);
  const su = WATER_V1.surface;
  u.uSurface.value.set(su.baseRoughness, su.refraction, su.reflectionDistort);
  u.uGlint.value = WATER_V1.glint;
  u.uDebug.value = WATER_V1.debug;
}

/** The bench/debug panel fields: sim state plus last frame's pass stats. */
function syncReport(d: SeaConfigDeps): void {
  d.params.ocean = d.sim.state; // by reference: the loop allocates nothing
  const di = d.depth.info();
  d.params.seaMesh.depthBakes = di.bakes;
  d.params.seaMesh.depthMs = di.lastMs;
  d.params.seaMesh.depthPending = di.pending;
  const sh = d.shore.info();
  d.params.seaMesh.shoreBakes = sh.bakes;
  d.params.seaMesh.shoreMs = sh.lastMs;
  d.params.seaMesh.shorePending = sh.pending;
  d.params.seaMesh.shoreHasCoast = sh.hasCoast;
  d.params.seaMesh.shoreCentreX = sh.centreX;
  d.params.seaMesh.shoreCentreZ = sh.centreZ;
  d.params.seaMesh.shoreExtentM = U.uShoreExtent.value;
  d.params.seaMesh.gridTris = d.view.coarse === 1 ? d.view.gridTris[1]! : d.view.gridTris[0]!;
  d.params.seaMesh.updateMs = +d.view.updateMs.toFixed(3);
  // Last frame's offscreen passes (the surface's render() runs after update()).
  const sb = d.buffers.info();
  d.params.seaMesh.refractionMs = sb.refractionMs;
  d.params.seaMesh.reflectionMs = sb.reflectionMs;
  d.params.seaMesh.refractionDrawn = sb.refractionDrawn;
  d.params.seaMesh.reflectionDrawn = sb.reflectionDrawn;
  d.params.seaMesh.refractionCalls = sb.refractionCalls;
  d.params.seaMesh.refractionTris = sb.refractionTris;
  d.params.seaMesh.reflectionCalls = sb.reflectionCalls;
  d.params.seaMesh.reflectionTris = sb.reflectionTris;
  // Why the two passes are off: false means no water cell within
  // `WATER_V1.passesRangeM`/`grid.cullRangeM`, which is the inland answer; with true
  // and `refractionDrawn: false` it was sceneBuffers' frustum test instead.
  d.params.seaMesh.seaInRange = d.view.seaInRange;
}

export function syncSeaConfig(d: SeaConfigDeps): void {
  syncShared();
  syncOptics(d);
  syncReport(d);
}
