/* groundTrees.ts - what a TREE row (GroundSpeciesSpec.tree) of the ground fill does differently.
 * Purpose: a streamed tree must look like the stand tree beside it: the same crown light and sun
 *   shadows (ptMaterials canopy), the same far bake and relight ('ptOak' pack), the same branch wind,
 *   and near tiers that dither into each other instead of popping.
 * Inputs: the species' built LODs + maps, the live wind and sun uniforms.
 * Outputs: near materials, the far pack, the wind/sun drive, the tier fades (iFade) and casters.
 * Invariants:
 * - the far pack is baked at PACK_HEIGHT, the height the shared relight's crown depth is written for,
 *   so a tree's field scales by treeScaleOf(); every other row keeps scale 1;
 * - iFade follows ptStand's mask: f <= 1 dithers in, 2..3 is the exact complement;
 * - every near tier casts in all three sun cascades, with the wind-moved depth twins.
 * How to change safely: light, bake and mask belong to the stand (veg/pt); change them there and
 *   both kinds of tree move together. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { GROUND_SWAY, type GroundSpeciesSpec } from '../../config/habitat/compositions/groundCover';
import { PT_BUSH_WIND, PT_FORB_SWAY, PT_OAK_FLUTTER, PT_OAK_STRENGTH_PER_MPS, PT_OAK_WIND } from '../../config/ptWind';
import { setPtTreeFarLook } from '../../config/impostorLook';
import { bakePtImpostor, type PtImpostorBakeResult } from '../../veg/pt/ptImpostorBake';
import type { PtBuildResult } from '../../veg/pt/ptBuild';
import { ptMaterials, leafRoughFloorFor, type PtMaterials } from '../../veg/pt/ptMaterials';
import type { PlantMesh } from '../../veg/pt/plantMesh';
import { installLevelFadeMask } from '../../veg/pt/ptStand';
import { ALL_CASCADES, registerCaster } from '../shadow/shadowCasters';
import { U } from '../shared/uniforms';

const PACK_HEIGHT = 25;
/** Metres over which one near tier dithers into the next. */
export const TIER_FADE_M = 5;

/** Rows whose near tiers dither into each other; the pool then follows the camera every metre. */
export const fadesTiers = (spec: GroundSpeciesSpec): boolean => spec.tree === true || spec.lightL2 === true;

/** World scale of the far pack per unit of record scale. */
export function treeScaleOf(spec: GroundSpeciesSpec): number {
  return spec.tree ? spec.heightM / PACK_HEIGHT : 1;
}

/** The species' one near material pair. */
export function nearMaterialsOf(spec: GroundSpeciesSpec, built: PtBuildResult, groundShade: boolean): PtMaterials {
  const branchOn = built.lods[0]!.wood.hasAttribute('bwind') && new URLSearchParams(pageSearch()).get('ptBranchWind') !== '0';
  if (spec.tree) {
    const mats = ptMaterials(built.maps, spec.heightM, {
      placed: true, branch: branchOn ? PT_OAK_WIND : null, canopy: true, leafTint: spec.leafTint ?? [1, 1, 1]
    });
    installLevelFadeMask([mats.bark, mats.leaf]);
    return mats;
  }
  const mats = ptMaterials(built.maps, spec.heightM, {
    groundShade, leafRoughFloor: leafRoughFloorFor(spec.species),
    placed: true, branch: branchOn ? PT_BUSH_WIND : null, forb: branchOn ? null : PT_FORB_SWAY
  });
  if (fadesTiers(spec)) installLevelFadeMask([mats.bark, mats.leaf]);
  return mats;
}

/** The species' far pack. A tree bakes from L2, the mesh it hands over to. */
export function bakeFar(renderer: THREE.WebGLRenderer, spec: GroundSpeciesSpec, built: PtBuildResult): Promise<PtImpostorBakeResult | null> {
  const L = built.lods;
  return spec.tree ? bakePtImpostor(renderer, [L[2]!, L[1]!, L[2]!], built.maps, spec.heightM)
    : bakePtImpostor(renderer, L, built.maps, spec.heightM, { refH: spec.refHM, kind: 'ptGround', radiusMinM: 0.35, cut: spec.farCut, cellPx: spec.farCellPx });
}

/** The far relight a tree shares with the stand (ground plants keep their pack's own). */
export function setFarLook(spec: GroundSpeciesSpec, imp: THREE.Mesh | null): void {
  if (spec.tree) setPtTreeFarLook((imp?.material as THREE.ShaderMaterial | undefined)?.uniforms, spec.leafTint ?? [1, 1, 1], spec.farShade);
}

/** Drive every species from the live wind, sun and sky: a fixed sun makes a plant glow at night. */
export function driveGroundPlants(states: ReadonlyArray<{ readonly spec: GroundSpeciesSpec; nearMat: PtMaterials | null }>): void {
  const k = Math.min(GROUND_SWAY.max, GROUND_SWAY.perMps * U.uWindSpeed.value);
  const d = U.uWindDir.value; // (x, z) - the TSL breeze is (cos a, sin a) on (x, z)
  const direction = (Math.atan2(d.y, d.x) * 180) / Math.PI;
  for (const { spec, nearMat } of states) {
    if (!nearMat) continue;
    if (spec.tree) nearMat.wind.update(U.uTime.value, PT_OAK_STRENGTH_PER_MPS * U.uWindSpeed.value, { direction, flutter: PT_OAK_FLUTTER });
    else nearMat.wind.update(U.uTime.value, k, { direction, flutter: GROUND_SWAY.flutter });
    nearMat.setSun(U.uKeyDir.value, U.uKeyColor.value, 1);
    nearMat.setAmbient(U.uSkyColor.value, U.uGroundColor.value);
  }
}

interface Tier { wood: PlantMesh; leaf: PlantMesh }

/** Register a tree's near tiers as sun casters. */
export function armTreeTiers(tiers: readonly Tier[], mats: PtMaterials): void {
  const live = (m: PlantMesh): PlantMesh[] => (m.live > 0 ? [m] : []);
  registerCaster({ provider: () => tiers.flatMap((t) => live(t.wood)), depthFor: () => mats.barkDepth, cascades: ALL_CASCADES }, mats.barkDepth);
  registerCaster({ provider: () => tiers.flatMap((t) => live(t.leaf)), depthFor: () => mats.leafDepth, cascades: ALL_CASCADES }, mats.barkDepth);
}

/** Share of the way from a tier into the next at distance d, 0..1: the last TIER_FADE_M before the edge, half of a short tier. */
export function tierBlend(d: number, edgeM: number): number {
  const w = Math.min(TIER_FADE_M, edgeM / 2);
  return Math.min(1, Math.max(0, (d - (edgeM - w)) / w));
}

/** Write one plant's fade. */
export function setFade(tier: Tier, i: number, f: number): void {
  tier.wood.setFadeAt(i, f); tier.leaf.setFadeAt(i, f);
}
