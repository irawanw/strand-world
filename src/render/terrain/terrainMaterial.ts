/* terrainMaterial.ts - per-node ShaderMaterial for CDLOD terrain.
 * Purpose: one material instance per node (shared program, per-node uniforms
 * for origin/size/morph/height/normal textures). Shader sources come from
 * src/shaders/*.glsl?raw; the `#include "lib/..."` markers are resolved by
 * string concat here (three.js ShaderChunk would also work; concat keeps the
 * chunk text greppable in the built bundle).
 * Invariants: uniform names must match the shader headers exactly; height
 * texture is R32F metres; normal texture RGBA16F, xy = nx,nz of the own-step
 * central difference and zw = the parent-step field, both already [-1,1]
 * (workers/terrainJob.ts). uEdgeBlend is written per node per frame by
 * terrainSystem from the drawn partition (edgeBlend.ts): +1 on an edge whose
 * neighbour is one level coarser, where the shader blends to zw. The returned
 * `u` object is the material's uniforms bag (shared references): mutate u,
 * never reassign.
 * The sky/lighting uniforms come from the shared uniform object `U`
 * (render/shared/uniforms.ts), which render/light.ts writes once per frame and
 * every material spreads: a node can never shade under a different
 * sky than the dome draws, and no per-node or per-frame copying is needed at
 * all - not even for the float uniforms.
 * The ground's CONSTANT per-layer tables are in neither bag: they live in the one
 * GroundTables uniform buffer (render/materials/groundTables.ts), listed in
 * `material.uniformsGroups` below, because three re-uploads array uniforms on every draw
 * and there are ~55 of these materials per frame.
 * How to change safely: a uniform only ONE material owns belongs in the literal
 * below; anything two materials read belongs in shared/uniforms.ts. */
import * as THREE from 'three';
import { SHELL_H_M, SHELL_TILE_M } from '../tsl/shellTipField';
import { U } from '../shared/uniforms';
import type { SharedUniforms } from '../shared/uniformTypes';
import { createGroundUniforms, type GroundUniforms } from '../materials/groundUniforms';
import { GROUND_TABLES } from '../materials/groundTables';
import { resolveGlsl } from '../shared/glslIncludes';
import vertSrc from '../../shaders/terrain.vert.glsl?raw';
import fragSrc from '../../shaders/terrain.frag.glsl?raw';
import { STRATA_V1 } from '../../config/terrain';
import { MAT_LAYER } from '../../config/materials';
import { strataJitter } from '../../world/height/strata';
import { CUTS_UNIFORM } from './cutsUniform';
import { killDefines, TERRAIN_KILLS } from '../../debug/kills';
import { realDefines, realGroupArmed } from '../shared/realDefines';
import { REAL_V1, horizonCompiled, realOn } from '../../config/realism';
import { habitatTrailArmed } from '../../config/habitat/materialBridge';

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);
/* the debug views (11-45), the `?off` / `?wg2ab` switches and the dump outputs are a
 * LOT of fragment code, and living in the one always-compiled shader cost 13-46 % GPU ms
 * on the vista series (measured, TRACKER). They are now behind a define and get their
 * own program, built only when the URL asks for any of them - a normal frame compiles the
 * clean shader. `setTerrainDebugShaders` must be called before any terrain material is
 * created (App does it right before the systems, which is before streaming starts). */
const FRAG_DEBUG = `#define STRAND_DEBUG_VIEWS 1\n${FRAG}`;
let debugShaders = false;
export function setTerrainDebugShaders(on: boolean): void {
  debugShaders = on;
}
/* The ground shell (`?gShell=1`): the parallax tuft shell (ground/groundShell.glsl) needs
 * a define + the tip-field texture on EVERY terrain material. Same rule as
 * setTerrainDebugShaders: called before the first material is created (App.ts). */
let shellTex: THREE.Texture | null = null;
let shellNear: THREE.Vector2 | null = null;
let shellTone: THREE.Vector4 | null = null;
export function setGroundShell(
  tex: THREE.Texture | null,
  nearBand?: readonly [number, number],
  tone?: readonly [number, number, number]
): void {
  shellTex = tex;
  shellNear = nearBand ? new THREE.Vector2(nearBand[0], nearBand[1]) : null;
  shellTone = tone ? new THREE.Vector4(tone[0], tone[1], tone[2], 0) : null;
}
/* The understory (`?gUnder=1`): (tip mix, gap mix, range m) from
 * config/grass/understory.ts; define + vec3 only, no extra texture. Same
 * before-first-material rule as setGroundShell. */
let underU: THREE.Vector3 | null = null;
export function setGroundUnder(mix: readonly [number, number, number]): void {
  underU = new THREE.Vector3(mix[0], mix[1], mix[2]);
}
/* The grass-cover cost arm (`?gCover=1`, docs/G8_PERF.md L3): (enabled, cover
 * threshold, near m, far m). In the near..far band, where the splat says the
 * pixel is under a grass carpet, the ground drops its hex anti-repeat and
 * 3rd/4th splat layers (groundRules.glsl); past far m the blades are sub-pixel
 * so the far/vista ground keeps full detail. Uniform-only: off (x == 0) leaves
 * the golden path, so no recompile and flags-off golden byte-identical. Same
 * before-first-material rule as setGroundShell. */
let coverArmU: THREE.Vector4 | null = null;
export function setGroundCover(coverThresh: number, nearM: number, farM: number): void {
  coverArmU = new THREE.Vector4(1, coverThresh, nearM, farM);
}

/* The `?gCheap=1` cost arm: inside the blade ring, ground pixels under a dense
 * sward draw the stored floor colour and skip every other stage. Uniform-only,
 * so off leaves the golden path (same before-first-material rule as setGroundCover). */
let cheapU: THREE.Vector3 | null = null;
export function setGroundCheap(radiusM: number, coverThresh: number): void {
  cheapU = new THREE.Vector3(1, radiusM, coverThresh);
}
/* The floor tone pull (`?gTone`, config/grass/tone.ts): lib/meadow.glsl's
 * bladeMeanCol multiplies the floor by uTonePull so it agrees with the
 * tone-pulled blades it is the mean of (docs/G9_SEAMLESS_GRASS.md item 1). (1,1,1) when ?gTone=0,
 * so the A/B off value leaves the floor byte-identical. Same
 * before-first-material rule as setGroundShell. */
let tonePullU: THREE.Vector3 | null = null;
export function setGroundTone(pullK: readonly [number, number, number] | null): void {
  tonePullU = pullK ? new THREE.Vector3(pullK[0], pullK[1], pullK[2]) : null;
}
const fragmentSource = (): string => (debugShaders ? FRAG_DEBUG : FRAG);

/** 1x1 placeholder so an un-streamed node never samples a null texture. */
export function makePlaceholder(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

/** The PER-NODE slots both backends write every frame (terrainSystem owns them).
 * The WebGL material's bag is bigger; the WebGPU material's slots are TSL nodes that
 * happen to have the same `.value` shape, so the streaming code drives either. */
export interface TerrainNodeUniforms {
  uOrigin: { value: THREE.Vector2 };
  uSize: { value: number };
  uMorph: { value: number };
  /** Shading morph (see terrain.frag.glsl): camera world XZ and the ramp start
   * k * node size. uMorph stays the geometry morph the vertex shader uses. */
  uMorphCam: { value: THREE.Vector2 };
  /** WebGPU only: see terrainMaterialTsl.ts TerrainRefs */
  uArrive?: { value: number };
  uMorphSplit: { value: number };
  uSkirtH: { value: number };
  /** tile-stream probe: (state 0 baked / 1 never streamed / 2 queued for the
   * upload budget, ageMs on the state it is in, level, 0). Written per node by
   * terrainSystem; debug view 17 draws it, so a plate says which tile is in which
   * state instead of leaving "the quads are baked differently" a guess. */
  uTileState: { value: THREE.Vector4 };
  /** RGBA32F: the three R2 cut channels at this node's step / at the parent's. */
  uHeight: { value: THREE.Texture };
  uHeightParent: { value: THREE.Texture };
  /** One RGBA16F grid per cut: [full, mid, low], xy own step / zw parent step. */
  uNormalFull: { value: THREE.Texture };
  uNormalMid: { value: THREE.Texture };
  uNormalLow: { value: THREE.Texture };
  /** The live camera world XZ (the cut blend input; uMorphCam is the shading
   * morph's copy of the same point, both written once per frame). */
  uCamXZ: { value: THREE.Vector2 };
  /** GROUND-V2 B3: 1 on the 0.25 m fine node, 0 on CDLOD nodes (edge fade). */
  uFineAmp?: { value: number };
  /** The two cut blend bands, metres: fullToMid near/far, midToLow near/far.
   * Constant from config; cuts.ts `blendWeights` is the CPU twin. */
  uCuts: { value: THREE.Vector4 };
  uEdgeBlend: { value: THREE.Vector4 };
}

export interface TerrainUniforms extends SharedUniforms, GroundUniforms, TerrainNodeUniforms {
  /** strata: (bench metres, band contrast), the rock slope ramp, and the
   * bed geometry (dip X/Z, spacing jitter and its period in benches; the wobble
   * amplitude in beds and its ground wavelength in metres) - all straight from
   * config/terrain.STRATA_V1 so the shader cannot disagree with the CPU
   * transform that drew the benches (see terrain.frag.glsl, strataCoord). */
  uStrata: { value: THREE.Vector2 };
  uStrata2: { value: THREE.Vector4 };
  uStrata3: { value: THREE.Vector2 };
  uRockSlope: { value: THREE.Vector2 };
  /** The splat layer the shore band paints with: `MAT_LAYER.sand`.
   * A constant from the material table that only the terrain shader reads, so it lives
   * here and not in the shared bag - and it is the same index the CPU rules use, so the
   * band cannot drift onto another material. */
  uSandLayer: { value: number };
}

export interface TerrainMaterial {
  mat: THREE.ShaderMaterial;
  u: TerrainUniforms;
}

/** The program's defines, built the same way for every one of the ~55 node materials: the
 * `?tk=` cost arms, the real-mode arms (`?real=1`, `?rk=`), and the optional features whose
 * presence module state above decided (`setGroundShell`, `setGroundUnder`). A function of
 * nothing, called per material, because that state can change after boot - a constant would
 * freeze the shell out of every material made before it. */
function terrainDefines(): Record<string, string> {
  return {
    // killDefines: dev-only `?tk=` cost arms (debug/kills.ts), empty elsewhere.
    // realDefines: `?real=1` + `?rk=` arms (docs/realism/README.md 5), empty on a live URL.
    ...killDefines('tk', TERRAIN_KILLS),
    // CP1.7: the sward group has no `enabled` of its own - it is real mode or nothing, and
    // `?rk=SWARD` arrives through killDefines inside realDefines. The CPU side asks the same
    // arm for the values it writes (`realGroupArmed`), so one parameter switches both.
    // CP1.9s: the sky-visibility ambient (lib/horizon.glsl) rides the ground's AO argument.
    ...realDefines({
      SHADOW: REAL_V1.shadow.enabled, SWARD: true, HORIZON: horizonCompiled(),
      // CP2.5c: the ground's canopy stand-in. REAL_STANDIN only picks WHICH values the one
      // code path gets (config/grass/standIn.ts); `?rk=STANDIN` / `?tk=STANDIN` switch it off.
      STANDIN: true,
      // R3 CP3.2: the ground material's own real term - the thatch floor under the sward
      // (ground/groundGrassFloor.glsl). Like SWARD it has no `enabled` of its own: it is
      // real mode or nothing, and `?rk=GROUND` arrives through killDefines inside
      // realDefines. Before CP3.2 this name was a DEAD kill - listed in debug/kills.ts,
      // read by no shader - which is why RL3.1 could not A/B its own layers.
      GROUND: true,
      CARDS: realGroupArmed('CARDS') && REAL_V1.grass.cards.enabled // CP2.10: shell stroke mean = atlas mean
    }),
    // The tap count is a define, not a branch: 1 tap and 5 taps are different programs, and
    // a live page must not even carry the constant (`?real=1` only).
    ...(realOn() ? { SHADOW_PCF: String(REAL_V1.shadow.pcf) } : {}),
    ...(shellTex ? { G_SHELL: '' } : {}),
    ...(underU ? { G_UNDER: '' } : {}),
    ...(habitatTrailArmed() ? { HABITAT_TRAIL: '' } : {})
  };
}

export function createTerrainMaterial(
  height: THREE.Texture,
  heightParent: THREE.Texture,
  normalFull: THREE.Texture,
  normalMid: THREE.Texture,
  normalLow: THREE.Texture
): TerrainMaterial {
  const u: TerrainUniforms = {
    // spread FIRST so a node can never shadow a shared name by accident
    ...U,
    // the splat rule table, per-layer look and cost knobs: built once, never per frame
    ...createGroundUniforms(),
    uOrigin: { value: new THREE.Vector2() },
    uSize: { value: 1 },
    uMorph: { value: 0 },
    uMorphCam: { value: new THREE.Vector2() },
    uMorphSplit: { value: 1 },
    uSkirtH: { value: 1 },
    uTileState: { value: new THREE.Vector4(0, 0, 0, 0) },
    uHeight: { value: height },
    uHeightParent: { value: heightParent },
    uNormalFull: { value: normalFull },
    uNormalMid: { value: normalMid },
    uNormalLow: { value: normalLow },
    uCamXZ: { value: new THREE.Vector2() },
    uCuts: { value: CUTS_UNIFORM },
    // all zero until terrainSystem knows this node's place in the partition
    uEdgeBlend: { value: new THREE.Vector4() },
    uStrata: {
      value: new THREE.Vector2(STRATA_V1.reliefRefM / STRATA_V1.count, STRATA_V1.bandContrast)
    },
    uStrata2: {
      value: new THREE.Vector4(
        STRATA_V1.dipX,
        STRATA_V1.dipZ,
        // the clamped slide, so the shader puts its band on the CPU's riser
        strataJitter(STRATA_V1),
        STRATA_V1.bedPeriod
      )
    },
    uStrata3: { value: new THREE.Vector2(STRATA_V1.dipWave, STRATA_V1.dipWaveM) },
    uRockSlope: { value: new THREE.Vector2(STRATA_V1.rockSlopeLo, STRATA_V1.rockSlopeHi) },
    uSandLayer: { value: MAT_LAYER.sand },
    // ground shell: read only under G_SHELL; a plain bag entry when the shell is off.
    uShellTex: { value: shellTex },
    uShellA: { value: new THREE.Vector2(SHELL_TILE_M, SHELL_H_M) },
    uShellNear: { value: shellNear ?? new THREE.Vector2(12, 16) },
    uShellTone: { value: shellTone ?? new THREE.Vector4(0.55, 0, 1, 0) },
    // FIX.1c: the aerial pull reads `uAerialAlbedo`/`uAerialAlbedoK`, which arrive
    // through shared/cardUniforms.ts in U - the old uCardAtlasMean key is gone.
    uUnder: { value: underU ?? new THREE.Vector3(0, 0, 1) },
    uCoverArm: { value: coverArmU ?? new THREE.Vector4(0, 0, 0, 0) },
    uCheapGrass: { value: cheapU ?? new THREE.Vector3(0, 0, 0.5) },
    uTonePull: { value: tonePullU ?? new THREE.Vector3(1, 1, 1) },
  };
  const mat = new THREE.ShaderMaterial({
    name: 'terrain',
    vertexShader: VERT,
    fragmentShader: fragmentSource(),
    defines: terrainDefines(),
    uniforms: u as unknown as Record<string, THREE.IUniform>,
    // one buffer for all ~55 node materials; three uploads it at most once per frame
    uniformsGroups: [GROUND_TABLES],
    side: THREE.DoubleSide // skirts fold downward; keep them lit from below-ish
  });

  return { mat, u };
}
