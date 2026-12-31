/* groundSurfaceTsl.ts - binds shaders/ground/groundSurface.wgsl into the terrain graph.
 * Purpose: rocky slopes for the WebGPU terrain, laid over the splat's ground.
 * Inputs: world position, smooth ground normal, landform slope (deg), rule moisture,
 *   view depth; the shared material arrays (no new texture binding: the terrain fragment
 *   is at the 16-texture limit) and GROUND_SURFACE_V1.
 * Outputs: colour + cover k (0 = the ground below is untouched), shading normal, roughness.
 * Invariants: native WGSL on purpose - real branches skip every tap on flat ground, and
 *   explicit gradients keep taps inside branches legal. Constants are compiled in.
 * How to change safely: numbers in config/ground/groundSurface.ts; `?gs=0` (debug only)
 *   removes the layer for an A/B. */
import { cameraPosition, float, sampler, wgsl, wgslFn } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { GROUND_PARALLAX_V1 as P, GROUND_SOIL_V1 as S, GROUND_SURFACE_V1 as G, MEADOW_FAR_V1 as M, SOIL_LOOK_V1 as L } from '../../config/ground/groundSurface';
import { MATERIAL_SLICE_IDS } from '../../config/materialVariants';
import { ROCK_SKIN_V1 as K } from '../../config/rockSkin';
import { GROUND_TILE_IDS } from '../materials/groundTiles';
import { urlParam } from '../../core/urlQuery';
import libSrc from '../../shaders/ground/groundSurfaceLib.wgsl?raw';
import ledgeSrc from '../../shaders/ground/groundLedge.wgsl?raw';
import slopeSrc from '../../shaders/ground/groundSlopeLib.wgsl?raw';
import meadowSrc from '../../shaders/ground/groundMeadow.wgsl?raw';
import parallaxSrc from '../../shaders/ground/groundParallax.wgsl?raw';
import mainSrc from '../../shaders/ground/groundSurface.wgsl?raw';
import type { TerrainSharedTsl } from './terrainSharedTsl';

export const GROUND_SURFACE_ON = urlParam('gs') !== '0';

const slice = (id: string): number => {
  const i = [...MATERIAL_SLICE_IDS, ...GROUND_TILE_IDS].indexOf(id);
  if (i < 0) throw new Error(`groundSurface: no scan ${id}`);
  return i;
};
/** Mean linear luminance of a scan, measured off the pack (12-30). */
const SCAN_LUM: Record<string, number> = { scree: 0.171, v_grass_ground: 0.125 };
const scanLum = (id: string): number => SCAN_LUM[id] ?? 0.15;
const f = (v: number): string => v.toFixed(5);
const vec = (v: readonly number[]): string => `vec${v.length}<f32>(${v.map(f).join(', ')})`;

const CONSTS = `
const GS_SLAB: i32 = ${slice(G.slabScan)};
const GS_DEBRIS: i32 = ${slice(G.debrisScan)};
const GS_SLAB_M: f32 = ${f(G.slabM)};
const GS_BENCH_M: f32 = ${f(G.benchM)};
const GS_DEBRIS_M: f32 = ${f(G.debrisM)};
const GS_NEAR = ${vec(G.nearM)};
const GS_BARE_DEG: f32 = ${f(G.bareDeg)};
const GS_CRAG: f32 = ${f(1 / G.cragM)};
const GS_GRAIN: f32 = ${f(1 / G.grainM)};
const GS_ROCK_GRAIN: i32 = ${slice(G.rockGrain)};
const GS_TURF_GRAIN: i32 = ${slice(G.turfGrain)};
const GS_GRAIN_LUM = ${vec([scanLum(G.rockGrain), scanLum(G.turfGrain)])};
const GS_SOLID_DEG: f32 = ${f(G.solidDeg)};
const GS_DIP: f32 = ${f(G.dip)};
const GS_BUMP = ${vec(G.bump)};
const GS_EARTH: i32 = ${slice(L.earthScan)};
const GS_STONY: i32 = ${slice(L.stonyScan)};
const GS_SAND: i32 = ${slice(L.sandScan)};
const GS_MOSS: i32 = ${slice(L.mossScan)};
const GS_SOIL_TILE = ${vec([1 / L.earthM, 1 / L.stonyM, 1 / L.sandM, 1 / L.mossM])};
const GS_EARTH_T = ${vec(L.earthTint)};
const GS_STONY_T = ${vec(L.stonyTint)};
const GS_SAND_T = ${vec(L.sandTint)};
const GS_LIE: i32 = ${slice(L.lieScan)};
const GS_LIE_TILE: f32 = ${f(1 / L.lieM)};
const GS_MOSS_LO = ${vec(K.mossLo)};
const GS_MOSS_HI = ${vec(K.mossHi)};
const GS_MOSS_RULE = ${vec([L.mossRise, L.mossWet, L.mossPatch])};
const GS_WET = ${vec(S.moist)};
const GS_MEADOW: i32 = ${slice(M.scan)};
const GS_MEADOW_TILE = ${vec([1 / M.tileM[0], 1 / M.tileM[1]])};
const GS_MEADOW_GAIN = ${vec(M.gain)};
const GS_MEADOW_LUSH = ${vec(M.lush)};
const GS_MEADOW_DRY = ${vec(M.dry)};
const GS_CRACK: f32 = ${f(1 / L.crackM)};
const GS_SOIL_EDGE = ${vec([-S.edge[0] - S.thinEdge, S.edge[1]])};
const GS_SOIL_BUMP: f32 = ${f(L.bump)};
const GP_FADE = ${vec(P.fadeM)};
const GP_RANGE = ${vec(P.height)};
const GP_DEPTH: f32 = ${f(P.depthM)};
const GP_STEPS: f32 = ${f(P.steps)};
const GP_SMOOTH: f32 = ${f(P.smoothMips)};
const GP_SHADE: f32 = ${f(P.shade)};
const GS_ROCK_GREY = ${vec(G.rockGrey)};
const GS_ROCK_TAN = ${vec(G.rockTan)};
const GS_DEBRIS_COL = ${vec(G.debris)};
const GS_TURF_A = ${vec(G.turfA)};
const GS_TURF_B = ${vec(G.turfB)};
`;

export interface GroundSurface {
  col: Node<'vec3'>;
  k: Node<'float'>;
  n: Node<'vec3'>;
  rough: Node<'float'>;
}

type SurfaceFn = (args: Record<string, unknown>) => Node<'mat4'>;
const lib = wgsl(CONSTS + libSrc);
const surfaceFn = wgslFn(mainSrc, [wgsl(slopeSrc, [lib]), wgsl(parallaxSrc, [lib])]) as unknown as SurfaceFn;
const ledgeFn = wgslFn(ledgeSrc, [lib]) as unknown as (args: Record<string, unknown>) => Node<'float'>;

const meadowFn = wgslFn(meadowSrc, [lib]) as unknown as SurfaceFn;

/** The turf past the blades: colour factor and world x/z tilt, both faded in by k. */
export function groundMeadowTsl(world: Node<'vec3'>, k: Node<'float'>, tables: TerrainSharedTsl): { factor: Node<'vec3'>; tilt: Node<'vec2'> } {
  const m = meadowFn({
    ta: tables.matAlbedo, sa: sampler(tables.matAlbedo),
    td: tables.matDetail, sd: sampler(tables.matDetail), world, k
  }).toVar() as unknown as { element(i: number): Node<'vec4'> };
  return { factor: m.element(0).xyz, tilt: m.element(1).xy };
}

/** Share of bare rock at a blade's foot on a steep face (vertex stage). */
export function groundLedgeTsl(world: Node<'vec3'>, n: Node<'vec3'>, tables: TerrainSharedTsl): Node<'float'> {
  const f = tables.field.sample(world.xz.mul(tables.fieldInv).add(0.5)).level(float(0));
  return ledgeFn({ td: tables.matDetail, sd: sampler(tables.matDetail), world, n, moist: f.x, drain: f.z });
}

export function groundSurfaceTsl(
  world: Node<'vec3'>,
  n: Node<'vec3'>,
  slopeDeg: Node<'float'>,
  moist: Node<'float'>,
  /** drainage line 0..1, landform curvature -1..1 (splat fields) */
  drain: Node<'float'>,
  curv: Node<'float'>,
  /** signed soil field (groundSoilTsl soilFieldTsl) */
  soil: Node<'float'>,
  viewZ: Node<'float'>,
  tables: TerrainSharedTsl
): GroundSurface {
  const m = surfaceFn({
    ta: tables.matAlbedo, sa: sampler(tables.matAlbedo),
    td: tables.matDetail, sd: sampler(tables.matDetail),
    world, n, slopeDeg, moist, drain, curv, soil, viewZ, eyePos: cameraPosition, sun: tables.keyDir
  }).toVar();
  const col = (i: number): Node<'vec4'> => (m as unknown as { element(k: number): Node<'vec4'> }).element(i);
  return { col: col(0).xyz, k: col(0).w, n: col(1).xyz, rough: col(1).w };
}
