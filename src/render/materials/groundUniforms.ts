/* groundUniforms.ts - the ground material's per-node uniform set.
 * Purpose: one place that turns the two data sources - the splat RULE table
 * (world/materials/splatTable.ts, the GPU encoding of config/materials) and the
 * per-layer LOOK parameters - plus SPLAT_V1.render's draw-cost knobs into the
 * uniforms shaders/lib/splat.glsl and shaders/lib/ground.glsl declare. The
 * terrain material spreads the result once at build; nothing writes it per frame.
 * The 16 CONSTANT per-layer tables (uMatLo..uMatPrefer, uMatTile/uMatTint/uMatHBlend,
 * uMatAvgCol/uMatAvgRough, uMatVar/uMatVarGain/uMatVarBias, uGrassDensityByLayer) are
 * NOT here any more: they are members of the GroundTables uniform buffer
 * (render/materials/groundTables.ts) that every terrain material lists once, because
 * three re-uploads array uniforms on every draw and the terrain draws ~55 nodes per
 * frame. What is left is the scalars and the Vector
 * knobs, which three caches and the debug GUI edits.
 * Inputs: none (reads SPLAT_V1 / MATERIALS_V1).
 * Outputs: `createGroundUniforms()`, a plain uniforms bag for a ShaderMaterial (the
 * knob literals live in groundUniformGroups.ts, one group per concept), and
 * `groundRule()`, the same rule encoding for a test or the CPU splat.
 * Layout: the four Vector4 knobs are Vector4s because the debug GUI edits their
 * components.
 * Invariants: the layer count is checked where the tables are packed (groundTables.ts
 * throws at build when the table and SPLAT_LAYERS disagree); the layer order is
 * config/materials MATERIALS_V1, which is also the packed texture array's order
 * (materialArrays.ts enforces the same list against the manifest).
 * How to change safely: a constant table belongs in groundTables.ts (the UBO) or, if
 * two different programs read it, in the shared bag U - never back into an array
 * uniform here, where it would cost an upload per drawn node. */

import * as THREE from 'three';
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';
import { MATERIALS_V1 } from '../../config/materials';
import { habitatMaterialTable } from '../../config/habitat/materialBridge';
import {
  encodeMaterialLook,
  encodeSplatTable,
  type SplatTableGpu,
} from '../../world/materials/splatTable';
import { SPLAT_GLSL_LAYERS } from './splatGlslLayers';
import { detailUniforms, meadowUniforms, mossUniforms, surfaceUniforms } from './groundUniformGroups';
import { bakeTipsTile } from '../../world/materials/mossTipsTile';

/* The tips tile is seed-free lattice noise: ONE texture for the whole page,
 * shared by every ground material (terrain nodes and the TSL bag). Never
 * disposed - three keeps the GL texture alive with the singleton; the page
 * owns it. */
let tipsTex: THREE.DataTexture | null = null;
function tipsTexture(): THREE.DataTexture {
  if (tipsTex) return tipsTex;
  const n = 512;
  const bytes = new Uint8Array(n * n), tex = new THREE.DataTexture(bytes, n, n, THREE.RedFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  // baked in the wait for the first ground: done here it held up the start of that wait
  setTimeout(() => { bytes.set(bakeTipsTile(n)); tex.needsUpdate = true; });
  tipsTex = tex;
  return tex;
}

export interface GroundUniforms {
  // uMatLo, uMatHi, uMatSoftLo, uMatSoftHi, uMatForestMin, uMatForestSoft, uMatPrefer,
  // uMatTile, uMatTint and uMatHBlend are GroundTables members (groundTables.ts): the
  // terrain program reads them from the uniform buffer, so binding them per node would
  // only re-upload ~55 copies of the same bytes.
  /** SPLAT_V1.weightFloor: share of the winner a layer needs to keep */
  uSplatFloor: { value: number };
  /** (layersNearM, layersMidM, layersOutM, heightCut): how many layers get sampled at
   * all, and the POC height-blend `cut` */
  uGroundA: { value: THREE.Vector4 };
  /** (triplanarDeg, triplanarRampDeg, triplanarMaxM, triplanarFadeM). The curvature
   * baseline is NOT here: the worker bakes that channel (workers/terrainJob.ts). */
  uGroundB: { value: THREE.Vector4 };
  /** (antiRepeatFlip, macroDesat, avgFromM, avgToM): the anti-repeat, the far macro
   * tint, and the range over which the ground stops sampling textures and draws each
   * layer's stored mean (U.uMatAvgCol) instead */
  uGroundC: { value: THREE.Vector4 };
  /** view distance (metres) by which the meso tile has grown to its far tile; NOT
   * `avgFromM`, which is when the ground stops reading textures at all */
  uFarScale: { value: number };
  /** (D m, grass-cover threshold): ground texture near-only (config/perfLook.ts,
   * `?gDetailM`). On covered pixels the texture fades to its stored mean across
   * (D, 2D) and the fetches stop at 2D; x = 0 leaves the fade off. */
  uTexNear: { value: THREE.Vector2 };
  /** (cutDeg, rampDeg): the slope half of the canopy mask, applied to the baked
   * canopy per pixel (MaterialFields.forestSlopeCut is the CPU twin) */
  uForestSlope: { value: THREE.Vector2 };
  /** 1 / world size (metres): `groundShade()` maps world XZ into the field
   * texture as `world * uFieldInv + 0.5`, so the bake (workers/fieldJob.ts) and
   * the sample cannot disagree about how big the world is. */
  uFieldInv: { value: number };
  /** (slopeDeg, heightM): the border-warp amplitudes (SPLAT_V1.warp). The warp
   * function itself is compiled into lib/splat.glsl, whose twin is
   * world/materials/warp.ts - only the amplitude travels. */
  uWarpA: { value: THREE.Vector2 };
  /** (slopeDeg, heightM, curvature, moisture): the patch-edge fray amplitudes
   * (SPLAT_V1.ragged). Like the warp, the function itself is compiled into
   * lib/splat.glsl and its twin is world/materials/warp.ts - only the amplitudes
   * travel, so the CPU rules and the shader cannot drift apart mid-frame. */
  uRagged: { value: THREE.Vector4 };
  /** (nearM, farM): the fray's two lattice periods */
  uRaggedP: { value: THREE.Vector2 };
  /** (albedo swing, wavelength m, wavelength2 m): the landform-scale colour drift */
  uBiome: { value: THREE.Vector3 };
  /** (rotStrength, cellTiles, weightExp): hex-tiling (shaders/lib/hextile.glsl) */
  uHexA: { value: THREE.Vector3 };
  /** (hexNearM, hexRampM, microGrainM): where hex runs, where it hands over, and the
   * pitch in metres of the procedural micro grain */
  uHexB: { value: THREE.Vector3 };
  /** (triHexMaxM, triHexRampM): how far hex-tiling pays inside a triplanar face */
  uHexC: { value: THREE.Vector2 };
  /** The variant-edge jitter (config/splat.ts `variantEdgeJitter`): a hex cell's hash
   * moves its scan choice by up to this many SCAN SLOTS, which is what makes a patch
   * border ragged at cell scale instead of a smooth contour of the patch noise. */
  uVarJitter: { value: number };
  /** (grain, normalMix, fadeInM, fadeOutM): the 0.3-1 m micro detail pass */
  uMicro: { value: THREE.Vector4 };
  /** (swing, longPeriodM, shortPeriodM): the 50-300 m macro colour swing */
  uMacro: { value: THREE.Vector3 };
  /** Boot bake of the macro field (macroTexture.ts singletons, shared by
   * identity): texture, world->uv map, switch distance (0 = compute path). */
  uMacroTex: { value: THREE.Texture };
  uMacroTexCfg: { value: THREE.Vector2 };
  /** CP1.8 skyline map, tan(horizon)/4, four azimuths per texture (lib/horizon.glsl).
   * Singletons owned by render/shadow/horizonBake.ts; 1x1 zero until it bakes. */
  uHorizonA: { value: THREE.Texture };
  uHorizonB: { value: THREE.Texture };
  /** x strength, y softness, z 1/worldSizeM, w baked(1)/off(0). */
  uHorizon: { value: THREE.Vector4 };
  /** CP1.9s: horizon.skyAo, the strength of the sky-visibility ambient (lib/horizon.glsl
   * horizonSkyVis). Same owner as the textures: horizonBake.ts, written with the bake. */
  uSkyAo: { value: number };
  uMacroBakeM: { value: number };
  /** under-grass: how far a grass-weighted pixel goes to the plant palette -
   * the SAME lush/straw pair and dry ramp grass.vert.glsl mixes the blades with, so a
   * gap and a blade agree. The per-layer density it gates is a GroundTables member. */
  uGrassGroundTint: { value: number };
  /** lab only: (blade shade, final-albedo mix weight); (0,0) = off. */
  uLabGround: { value: THREE.Vector2 };
  /** `?turf=0`: 0 = the C2 procedural turf pattern in the gaps is off. */
  uTurfOn: { value: number };
  uLushColour: { value: THREE.Color };
  /** ground shell (ground/groundShell.glsl): the tip field + (tile m, layer m).
   * Present only when `?gShell=1` baked a texture; read only under G_SHELL. */
  uShellTex?: { value: THREE.Texture | null };
  uShellA?: { value: THREE.Vector2 };
  /** shell band fade-in (start m, full m): (12,16) default, `?gNear` pulls it in. */
  uShellNear?: { value: THREE.Vector2 };
  /** `?gTone=1` palette pull: (gapK, gapTintK, tipK, -); default (0.55, 0, 1, 0). */
  uShellTone?: { value: THREE.Vector4 };
  // CP2.10's `uCardAtlasMean` is gone (FIX.1c): the aerial pull reads
  // `uAerialAlbedo`/`uAerialAlbedoK`, which ride in with cardUniforms.ts in `U`.
  /** `?gUnder=1` understory (ground/groundShell.glsl): (tip mix, gap mix, range m). */
  uUnder?: { value: THREE.Vector3 };
  /** `?gCover=1` grass-cover cost arm (groundRules.glsl): (enabled, cover
   * threshold, near m, far m); default (0,0,0,0) = off, flags-off golden. */
  uCoverArm?: { value: THREE.Vector4 };
  /** `?gCheap=1` cost arm: (enabled, radiusM, coverThresh) - dense-sward pixels
   * inside radiusM draw the stored floor colour only */
  uCheapGrass?: { value: THREE.Vector3 };
  uStrawColour: { value: THREE.Color };
  /** meadowBase() palette (lib/meadow.glsl) - the ONE floor
   * colour for ground and blade soil. uMeadow = (strawCap, patchGain,
   * thatchMix, value). Mirrored in grassMaterial.ts. */
  uMeadowLush: { value: THREE.Color };
  uMeadowStraw: { value: THREE.Color };
  uMeadowThatch: { value: THREE.Color };
  uMeadow: { value: THREE.Vector4 };
  /** straw share (base, dryMax) + floor:blade gain,
   * read by bladeMeanCol. Mirrored in grassMaterial.ts. */
  uStrawShare: { value: THREE.Vector2 };
  uFloorBladeGain: { value: number };
  /** `?gTone` floor tone pull (lib/meadow.glsl bladeMeanCol): the per-channel
   * blade albedo pull applied to the floor so it agrees with the tone-pulled
   * blades it averages; (1,1,1) = OFF (`?gTone=0`, the A/B off value). Set in
   * terrainMaterial.ts from toneFor(gTone).bladePullK (docs/G9_SEAMLESS_GRASS.md item 1). */
  uTonePull?: { value: THREE.Vector3 };
  /** (lo, hi) in dry-field units: the palette's lush->straw ramp. */
  uDryRamp: { value: THREE.Vector2 };
  /** the under-tint now reads the BLADES' dry field -
   * grassClump at this cell size, capped by this straw fraction - so a dry slope
   * cannot go 100 % straw under plants that stop at `uDryFieldMax`. */
  uFieldScaleM: { value: number };
  uDryFieldMax: { value: number };
  /** albedo multiplier under a full grass carpet (1 = off). */
  uCanopyAo: { value: number };
  /** sward floor shade (docs/G9_SEAMLESS_GRASS.md item 2): dark floor =
   * canopyAo x uFloorShadeK, ramped by uFloorShadeRamp, faded to 0 over
   * uFloorShadeBand (nearM, farM) - blade share ~3 % at 40 m. */
  uFloorShadeK: { value: number };
  uFloorShadeRamp: { value: number };
  uFloorShadeBand: { value: THREE.Vector2 };
  /** RL11h: the share of the top-down scan a steep triplanar face keeps
   * (`splat.render.triplanarTopFloor`); a bank never loses its own soil read. */
  uTriTopFloor: { value: number };
  /** RL1.7 CP1.7: the cavity floor of a CLOSED sward (`REAL_SWARD`,
   * ground/groundGrassFloor.glsl): where grass cover passes 0.6 the floor is the bottom of a
   * volume and takes this extra multiply. 1 = off - what a live page and `?rk=SWARD` get.
   * `REAL_V1.sward.floorDark` is the real-mode value. */
  uFloorDark: { value: number };
  /** Moss/under-grass fade (nearM, farM): blends smoothstep to zero across the
   * pair; past farM groundMoss stops, but groundUnderGrass's COLOUR keeps
   * running (only its detail fades), so the green does not stop at farM. */
  uMossUnderFade: { value: THREE.Vector2 };
  /** the blades' drift field (min,max) - the canopy AO follows it. */
  uFieldDens: { value: THREE.Vector2 };
  /** moss-as-ground (lib/ground.glsl): (gain, bumpAmp m, lumpM, grainM). */
  uMoss: { value: THREE.Vector4 };
  /* the cm tips field is baked by the CPU
   * (world/materials/mossTipsTile.ts, one seamless 0.72 m R8 tile) and the
   * ground shader samples it - 15 worleys per near moss fragment cost the
   * walk_path bench 12.5 ms of GPU main. uMossTipsInv = 1 / TILE_M. */
  uMossTips: { value: THREE.Texture };
  uMossTipsInv: { value: number };
  /** sRGB moss colours; the shader decodes with the pack's own curve. */
  uMossDry: { value: THREE.Color };
  uMossWet: { value: THREE.Color };
  uMossRough: { value: number };
  /** wet-hollow albedo multiplier (SPLAT_V1.render.mossGround.hollowDark). */
  uMossHollowDark: { value: number };
  /* the photo albedos that replace the flat moss tint
   * and the procedural turf ticks. (slice, tileM, gate/dark, enabled) - slice
   * is the uMatAlbedo array index of the variant scan, enabled is 0 when the
   * pack has no such slice (then the shader keeps the old procedural path). */
  uMossPhoto: { value: THREE.Vector4 };
  uTurfPhoto: { value: THREE.Vector4 };
  /** / the moss homes - rock/gravel layer ids the bias counts
   * (0.03 each), the layer whose wet concave cells turn to moss (bias 0.01),
   * and the layer the patch field must NEVER paint. */
  uMossRock: { value: THREE.Vector3 };
  uMossGrass: { value: number };
  uMossSand: { value: number };
  uMossForest: { value: number };
}

/** The rule encoding, exposed so a test can read the same numbers the GPU got. */
export function groundRule(cfg: SplatConfig = SPLAT_V1): SplatTableGpu {
  return encodeSplatTable(cfg, MATERIALS_V1);
}

export function createGroundUniforms(cfg: SplatConfig = SPLAT_V1): GroundUniforms {
  const t = encodeSplatTable(cfg, MATERIALS_V1);
  const look = encodeMaterialLook(habitatMaterialTable());
  if (t.layers !== SPLAT_GLSL_LAYERS || look.layers !== SPLAT_GLSL_LAYERS) {
    throw new Error(
      `splat table has ${t.layers} layers, shaders/lib/splat.glsl declares ${SPLAT_GLSL_LAYERS}`
    );
  }
  const r = cfg.render;
  return {
    ...surfaceUniforms(cfg, r, t),
    ...detailUniforms(r),
    ...meadowUniforms(),
    // the tips tile is the module-level singleton above, not a config knob
    uMossTips: { value: tipsTexture() },
    ...mossUniforms(r)
  };
}
