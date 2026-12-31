/* scottishPlants.ts - catalog DATA: 5 trees, 5 bushes and 5 flowers of the Scottish west coast.
 * Purpose: ground-fill rows (config/habitat/compositions/groundCover.ts GROUND_SPECIES ends with
 *   them): TreeGen preset key (catalog/trees.ts), habitat bands, grouping, streaming ring, cost.
 * Inputs: sea level + shore setback (groundSpec.ts). Outputs: SCOTTISH_PLANTS.
 * Habitats (heights are above the sea): pine on dry knolls and slopes to 500 m; birch everywhere
 *   but the bog, to 550 m; rowan single on the hillsides, the highest tree; alder at the loch and in
 *   wet hollows; holly single in and beside the low woods. Gorse on dry sunny banks, blackthorn and dog
 *   rose on low pasture, broom on the banks above them, blaeberry on the moor. Bluebell in the oak
 *   woods, flag iris on wet flat ground, thistle on dry pasture, poppy and daffodil in low meadow.
 * Invariants: rows stream by 256 m tiles round the camera, so nothing here is tied to one map.
 *   leafTint / farShade: measured in game, near mesh against far picture of the same tree.
 * How to change safely: the ring radius and cap are the cost (sites grow as radius^2); compare GPU
 *   ms and look at the mesh | impostor pair after any change. */
import type { HabitatLayer } from '../world/habitat/composition';
import { groundLayer, SEA_MIN_M as SEA, type GroundSpeciesSpec } from '../config/habitat/compositions/groundSpec';
import { OAK_WOODLAND_LAYER } from '../config/habitat/compositions/oakWoodland';

type Band = readonly [number, number, number, number];
/** One layer from its bands; `clump` = [min, max plants, sigma m], `cover` = the patch cut (lower = more patches). */
function habitat(slot: string, slopeDeg: Band, heightM: Band, moisture: Band,
  clump: readonly [number, number, number], cover: number, stragglerRate: number): HabitatLayer {
  return groundLayer(slot, { slopeDeg, heightM: heightM.map((h) => SEA + h) as unknown as Band, moisture, curvature: [-1, -0.8, 0.8, 1] },
    { patchCover: cover, stragglerRate, clumpPlants: [clump[0], clump[1]], clumpSigmaM: clump[2] });
}

/** What every tree row shares: ring, near meshes, budgets, grass clearing at the trunk only. */
const TREE = {
  streamRadiusM: 1500, meshM: 64, cap: 40, lodM: [16, 36], flyFadeM: [900, 1800], shadow: true, tree: true,
  nearTris: [450e3, 500e3, 500e3], footK: 0.05, minGapM: 3.5, fullFrac: 0.6, latticeM: 24, keepMax: 0.9, jitter: 0.9
} as const;
/** Every bush row: hazel's ring and tiers. A bush or flower is under ~40 px tall where its far picture
 *  takes over, so a 128 px bake holds it. */
const BUSH = {
  streamRadiusM: 500, meshM: 60, cap: 60, lodM: [6, 20], flyFadeM: [150, 450], shadow: false,
  farCut: [0.45, 0.5], farCellPx: 128, minGapM: 0.8, fullFrac: 0.6, latticeM: 12, keepMax: 0.9, jitter: 0.9
} as const;
/** Every flower row: real petals to 25 m, the baked far plant past it. */
const FLOWER = {
  streamRadiusM: 200, meshM: 27, cap: 300, lodM: [8, 25], flyFadeM: [60, 250], shadow: false, farCellPx: 128,
  fullFrac: 0.6, latticeM: 8, keepMax: 0.8, jitter: 0.9
} as const;
const size = (m: number): { refHM: number; heightM: number } => ({ refHM: m, heightM: m });

const TREES: readonly GroundSpeciesSpec[] = [
  { ...TREE, arm: 'gpPine', species: 'pineScots', name: 'Scots Pine', leafTint: [0.58, 0.54, 0.7], farShade: 1,
    ...size(15), spacingM: 52, patchScaleM: 170,
    layer: habitat('treePine', [0, 0, 30, 37], [12, 35, 380, 500], [0, 0, 0.42, 0.62], [2, 7, 9], 0.45, 0.04) },
  { ...TREE, arm: 'gpBirch', species: 'birchSilver', name: 'Silver Birch', leafTint: [0.95, 0.87, 0.82], farShade: 0.67,
    ...size(12), spacingM: 46, patchScaleM: 130,
    layer: habitat('treeBirch', [0, 0, 30, 37], [0, 10, 420, 550], [0.02, 0.08, 0.8, 0.97], [2, 7, 7], 0.45, 0.05) },
  { ...TREE, arm: 'gpRowan', species: 'rowan', name: 'Rowan', leafTint: [0.78, 0.62, 0.6], farShade: 0.84,
    ...size(8), spacingM: 50, patchScaleM: 90,
    layer: habitat('treeRowan', [3, 8, 33, 37], [15, 40, 480, 620], [0, 0.03, 0.7, 0.9], [1, 2, 6], 0.42, 0.06) },
  { ...TREE, arm: 'gpAlder', species: 'alder', name: 'Alder', leafTint: [1.04, 0.8, 0.96], farShade: 0.66,
    ...size(12), spacingM: 34, patchScaleM: 80,
    layer: habitat('treeAlder', [0, 0, 14, 22], [-10, 1, 70, 140], [0.4, 0.58, 1, 1.01], [2, 6, 6], 0.42, 0.03) },
  { ...TREE, arm: 'gpHolly', species: 'holly', name: 'Holly', leafTint: [0.98, 0.66, 0.6], farShade: 0.82,
    ...size(6.5), spacingM: 48, patchScaleM: 100, minGapM: 3,
    layer: habitat('treeHolly', [0, 0, 26, 34], [2, 8, 190, 290], [0.02, 0.1, 0.7, 0.85], [1, 3, 7], 0.42, 0.05) }
];

const BUSHES: readonly GroundSpeciesSpec[] = [
  { ...BUSH, arm: 'gpGorse', species: 'gorse', name: 'Gorse', ...size(1.3), spacingM: 17, patchScaleM: 60,
    layer: habitat('bushGorse', [2, 6, 34, 38], [0, 6, 220, 320], [0, 0, 0.35, 0.5], [2, 8, 3], 0.45, 0.03) },
  { ...BUSH, arm: 'gpSloe', species: 'blackthorn', name: 'Blackthorn', ...size(2.5), spacingM: 34, patchScaleM: 80, cap: 24, minGapM: 1.6,
    layer: habitat('bushBlackthorn', [0, 0, 24, 32], [0, 6, 130, 200], [0.02, 0.08, 0.6, 0.8], [2, 5, 3.5], 0.45, 0.03) },
  { ...BUSH, arm: 'gpRose', species: 'dogRose', name: 'Dog Rose', ...size(1.8), spacingM: 26, patchScaleM: 50, minGapM: 1.4,
    layer: habitat('bushDogRose', [0, 0, 24, 32], [0, 5, 160, 240], [0, 0.03, 0.55, 0.75], [1, 3, 3], 0.45, 0.05) },
  { ...BUSH, arm: 'gpBroom', species: 'broom', name: 'Broom', ...size(1.7), spacingM: 24, patchScaleM: 55, minGapM: 1.2,
    layer: habitat('bushBroom', [0, 3, 32, 38], [2, 8, 260, 380], [0, 0.03, 0.5, 0.7], [2, 6, 3], 0.45, 0.03) },
  { ...BUSH, arm: 'gpBlae', species: 'blaeberry', name: 'Blaeberry', ...size(0.5), spacingM: 9, patchScaleM: 40, cap: 200,
    streamRadiusM: 250, meshM: 45, minGapM: 0.4,
    layer: habitat('bushBlaeberry', [4, 9, 34, 38], [30, 60, 600, 800], [0.05, 0.12, 0.7, 0.9], [3, 10, 1.8], 0.42, 0.05) }
];

const FLOWERS: readonly GroundSpeciesSpec[] = [
  { ...FLOWER, arm: 'gpBell', species: 'bluebell', name: 'Bluebell', ...size(0.45), spacingM: 7, patchScaleM: 30, cap: 420,
    layer: { ...OAK_WOODLAND_LAYER, slot: 'flowerBluebell', patchCover: 0.42, stragglerRate: 0.02, clumpPlants: [6, 22], clumpSigmaM: 2.2 } },
  { ...FLOWER, arm: 'gpThistle', species: 'thistle', name: 'Thistle', ...size(1.1), spacingM: 13, patchScaleM: 28, cap: 120, streamRadiusM: 300,
    layer: habitat('flowerThistle', [0, 0, 28, 35], [0, 6, 300, 420], [0, 0, 0.45, 0.65], [1, 5, 2.4], 0.45, 0.05) },
  { ...FLOWER, arm: 'gpIris', species: 'flagIris', name: 'Flag Iris', ...size(0.9), spacingM: 9, patchScaleM: 24, streamRadiusM: 300,
    layer: habitat('flowerIris', [0, 0, 9, 15], [-20, 0, 90, 160], [0.4, 0.55, 1, 1.01], [5, 18, 1.8], 0.45, 0.02) },
  { ...FLOWER, arm: 'gpPoppy', species: 'poppyField', name: 'Field Poppy', ...size(0.6), spacingM: 9, patchScaleM: 34,
    layer: habitat('flowerPoppy', [0, 0, 18, 26], [0, 5, 110, 180], [0, 0, 0.4, 0.6], [3, 14, 2.2], 0.5, 0.02) },
  { ...FLOWER, arm: 'gpDaff', species: 'daffodil', name: 'Daffodil', ...size(0.42), spacingM: 9, patchScaleM: 26,
    layer: habitat('flowerDaffodil', [0, 0, 20, 28], [0, 5, 120, 200], [0.1, 0.2, 0.75, 0.95], [5, 18, 1.6], 0.48, 0.02) }
];

export const SCOTTISH_PLANTS: readonly GroundSpeciesSpec[] = [...TREES, ...BUSHES, ...FLOWERS];
