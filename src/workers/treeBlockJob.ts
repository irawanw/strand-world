/* treeBlockJob.ts - one square of forest: sites by the habitat's rule, seated, sorted into cells.
 * Purpose: the worker half of veg/pt/forestStream.ts. Inputs: TreeBlockAsk + the ground window.
 * Outputs: TreeBlock (its buffers are moved to the page).
 * Invariants: a pure function of the block, the seed and the ground, so a square made again is the same wood.
 * How to change safely: the habitat is the page's (its trees are the ones grown); numbers live in config/habitat. */
import { FOREST_WALK_LAB } from '../config/forestWalkLab';
import { MEADOW_SLOPE_V1 } from '../config/habitat/compositions/meadowSlope';
import { OAK_WOODLAND_LAYER } from '../config/habitat/compositions/oakWoodland';
import { habitatNamed, type Habitat, type HabitatName } from '../config/habitat/regions';
import { WATER_V1 } from '../config/water';
import type { DemMap } from '../world/dem/demMap';
import { reliefSeatCpu } from '../world/groundRelief';
import { plantGrove, type Grove } from '../world/grove';
import type { TrailShape } from '../world/habitat/trail';
import type { HeightField } from '../world/height/height';
import type { MaterialFields } from '../world/materials/fields';
import { oakSites } from '../world/scatter/oakSites';
import { seatOnSlope } from '../world/scatter/slopeSeat';
import { BLOCK_M, blockGrid, sortBlock, type TreeBlock } from '../world/scatter/treeBlocks';
import { assignLayers, type SpeciesLayers } from '../world/scatter/treeLayers';
import { decodeWoodMap, pickTree, woodAt, woodTypeAt, type WoodMap, type WoodSample } from '../world/scatter/woodMap';
import type { BeachProbe } from '../world/shoreSetback';

export interface TreeBlockAsk {
  bx: number; bz: number; seed: number; habitat: HabitatName; trailShape: TrailShape | null;
  /** foot radius of a size-1 tree, metres (slope seat); the height trees are built at; layer rows */
  seatR: number; buildHeightM: number; rows: readonly SpeciesLayers[];
  /** trees a place has put by hand (world/grove.ts) */
  grove: Grove | null;
}
export interface ForestGround { height: HeightField; fields: MaterialFields; dem: DemMap | null; wood: WoodMap | null }

const STEP_M = 5.5, SCORE_M = 50, JITTER = 0.9;
/** Edge of a surveyed wood map, metres: the home window. */
const WOOD_SPAN_M = 16000;
export const readWoodMap = (bytes: ArrayBuffer): WoodMap => decodeWoodMap(bytes, WOOD_SPAN_M);

/** The site rule of a habitat: the satellite's tree cover or the surveyed wood map, or the height rule where there is none. */
function woodRule(h: Habitat, map: WoodMap | null, seed: number, g: ForestGround): NonNullable<Parameters<typeof oakSites>[3]['wood']> {
  const s: WoodSample = { cover: 0, type: 0 }, top = h.woodRule.heightM[h.woodRule.heightM.length - 1]!;
  const up = (h.woodRule.realHeight ? g.dem?.header.baseM ?? 0 : 0) - WATER_V1.seaLevelM;
  const read = (x: number, z: number, y: number): WoodSample => woodAt(map, h.woodRule, x, z, y + up, seed, s);
  const mixed = h.woodTypes.some((w) => w.dense !== undefined);
  /** -1 = nobody looked from above */
  const seen = (x: number, z: number): number => g.height.treesAt?.(x, z) ?? -1;
  return {
    steepDeg: h.woodRule.steepDeg,
    cover: (x, z, y) => {
      const lone = y + up < top ? h.loneTree / h.canopyKeep : 0, t = seen(x, z);
      const wood = t < 0 ? read(x, z, y).cover : y + up < top ? t * h.woodRule.canopy : 0;
      const dense = wood > 0.05 && mixed ? h.woodTypes[t < 0 ? s.type : woodTypeAt(h.woodRule, x, z, y + up, seed)]?.dense ?? 1 : 1;
      return Math.max(wood * dense, t === 0 ? 0 : lone);
    },
    species: (x, z, y, ix, iz) => pickTree(h.woodTypes, seen(x, z) < 0 ? read(x, z, y).type : woodTypeAt(h.woodRule, x, z, y + up, seed), x, z, seed, ix, iz)
  };
}

export function treeBlock(a: TreeBlockAsk, g: ForestGround, beach: BeachProbe): TreeBlock {
  const habitat = habitatNamed(a.habitat), h = (x: number, z: number): number => g.height.heightAt(x, z);
  const grid = blockGrid(a.bx, a.bz, STEP_M, 0.5 * JITTER * STEP_M, SCORE_M);
  const wild = oakSites(g.height, g.fields, { trail: a.trailShape, rock: null }, {
    seed: a.seed, ...grid, stepM: STEP_M, jitter: JITTER, patchScaleM: 60, layer: OAK_WOODLAND_LAYER,
    frame: { sunFacingRad: MEADOW_SLOPE_V1.sunFacingRad }, seaLevelM: WATER_V1.seaLevelM,
    shoreSetbackM: FOREST_WALK_LAB.trees.shoreSetbackM, shoreProbe: beach, wood: woodRule(habitat, g.wood, a.seed, g),
    keepMax: habitat.canopyKeep, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: SCORE_M, eco: FOREST_WALK_LAB.trees.ecology
  });
  const inside = (x: number, z: number): boolean => Math.floor(x / BLOCK_M) === a.bx && Math.floor(z / BLOCK_M) === a.bz;
  const records = plantGrove(wild, a.grove, inside, habitat.trees, h);
  // a bole never floats: sunk into a bump, then seated at the lowest ground under its foot
  for (let i = 0; i < records.length; i += 6)
    records[i + 1]! += reliefSeatCpu(records[i]!, records[i + 2]!, records[i + 1]!, WATER_V1.seaLevelM);
  seatOnSlope(records, 6, (i) => a.seatR * records[i * 6 + 4]!, h);
  return sortBlock(records, assignLayers(records, a.buildHeightM, a.rows), a.bx, a.bz);
}
