/* javaPlants.ts - catalog DATA: the grasses, ferns, shrubs and tall herbs of Java, sea to volcano.
 * Purpose: the ground-fill rows of the `indonesia` habitat (config/habitat/regions.ts), same shape as
 *   catalog/scottishPlants.ts. Inputs: none. Outputs: JAVA_PLANTS.
 * Habitats (real heights above the sea): our own blade grass with white plumes alone on the savanna round the sand sea; a bush carpet with
 *   bracken and a little edelweiss on the walls above it, nest ferns on the forest floor, ginger, bamboo, banana and
 *   taro down in the warm valleys; cabbage, potato and leek in the highland farmers' plots.
 * Invariants: every row asks for real heights (`realHeight`); nothing grows on the sand (the site rule's own test).
 *   `cover` is the cut on the patch noise: higher = fewer patches.
 * How to change safely: the ring radius and cap are the cost (sites grow as radius^2). */
import type { HabitatLayer } from '../world/habitat/composition';
import { groundLayer, type GroundSpeciesSpec } from '../config/habitat/compositions/groundSpec';

type Band = readonly [number, number, number, number];
const WET: Band = [0.25, 0.45, 1, 1.01], ANY: Band = [-1, -0.5, 1, 1.01];
function habitat(slot: string, maxSlope: number, heightM: Band, moisture: Band,
  clump: readonly [number, number, number], cover: number, stragglerRate: number, land?: HabitatLayer['land']): HabitatLayer {
  return { ...groundLayer(slot, { slopeDeg: [-1, 0, maxSlope, maxSlope + 7], heightM, moisture, curvature: [-1, -0.9, 0.9, 1] },
    { patchCover: cover, stragglerRate, clumpPlants: [clump[0], clump[1]], clumpSigmaM: clump[2] }), steepDeg: maxSlope + 7, ...(land && { land }) };
}
const size = (m: number): { refHM: number; heightM: number } => ({ refHM: m, heightM: m });
/** Colours of the plumed grasses, linear: green foot, straw tip, cream head. */
const SAVANNA = { foot: [0.15, 0.23, 0.06], tip: [0.38, 0.44, 0.13], head: [0.92, 0.78, 0.47] } as const;
const ROW = { shadow: false, realHeight: true, fullFrac: 0.6, latticeM: 12, jitter: 0.9, farCellPx: 128 } as const;
/** Shrubs and big herbs: whole plants, far picture past 60 m. */
const SHRUB = { ...ROW, streamRadiusM: 500, meshM: 60, cap: 60, lodM: [6, 20], flyFadeM: [150, 450], farCut: [0.45, 0.5], minGapM: 1,
  keepMax: 0.9 } as const;
/** A bush carpet: real bushes past arm's length need a light far mesh and room for every bush within about 25 m. */
const CARPET = { ...SHRUB, lightL2: true, lodM: [3, 7], cap: 150, nearTris: [240e3, 320e3, 1200e3] } as const;
/** Herbs, ferns and plumed grasses: real blades to 27 m. */
const HERB = { ...ROW, streamRadiusM: 300, meshM: 27, cap: 300, lodM: [8, 25], flyFadeM: [60, 250], latticeM: 8, keepMax: 0.8 } as const;

/** Vegetables in rows (world/farmPlots.ts): real leaves to 15 m, far picture to 90 m; the ground's own paint goes on. */
const CROP_ROW = { ...ROW, streamRadiusM: 90, meshM: 15, cap: 420, lodM: [4, 9], flyFadeM: [40, 110], spacingM: 1, patchScaleM: 1, keepMax: 1, footK: 0.1,
  layer: habitat('javaFields', 31, ANY, ANY, [1, 1, 0], 1, 0) } as const;

export const JAVA_PLANTS: readonly GroundSpeciesSpec[] = [
  { ...HERB, arm: 'gpFount', species: 'fountainGrass', name: 'Fountain Grass', ...size(1.25), spacingM: 1.7, patchScaleM: 40, cap: 800,
    streamRadiusM: 150, flyFadeM: [40, 140], nearTris: [60e3, 200e3, 200e3], footK: 0,
    plume: { blades: 0, bladeLen: 0, bladeW: 0, stems: 8, headLen: 0.115, headR: 0.0145, spread: 0.22, nod: 0.2, wide: 0.6,
      ...SAVANNA, head: [0.95, 0.88, 0.7] },
    layer: habitat('javaFountain', 20, [1950, 2050, 2400, 2600], ANY, [1, 1, 0], 0.12, 0, 'open') },
  { ...HERB, arm: 'gpSilver', species: 'silverGrass', name: 'Silver Grass', ...size(1.9), spacingM: 13,
    plume: { blades: 26, bladeLen: 0.78, bladeW: 0.01, stems: 9, headLen: 0.2, headR: 0.019, spread: 0.24, nod: 0.16, ...SAVANNA },
    patchScaleM: 46, cap: 120, streamRadiusM: 300,
    layer: habitat('javaSilver', 46, [200, 600, 2700, 3000], ANY, [1, 3, 2.6], 0.5, 0.004, 'brush') },
  { ...HERB, arm: 'gpBrack', species: 'brackenTall', name: 'Mountain Bracken', ...size(1), spacingM: 8, patchScaleM: 30, cap: 260,
    layer: habitat('javaBracken', 50, [2250, 2400, 2900, 3100], ANY, [5, 16, 2.8], 0.3, 0.03, 'brush') },
  { ...HERB, arm: 'gpEdel', species: 'edelweiss', name: 'Javanese Edelweiss', ...size(0.7), spacingM: 12, patchScaleM: 36, cap: 260,
    layer: habitat('javaEdelweiss', 50, [2250, 2400, 3200, 3500], ANY, [3, 9, 1.8], 0.1, 0.005, 'brush') },
  { ...HERB, arm: 'gpNest', species: 'nestFern', name: 'Nest Fern', ...size(0.9), spacingM: 9, patchScaleM: 26, cap: 200,
    layer: habitat('javaNestFern', 31, [50, 300, 1700, 1950], ANY, [2, 8, 2.4], 0.42, 0.06) },
  { ...CARPET, arm: 'gpThick', species: 'greenThicket', name: 'Mountain Thicket', ...size(2), spacingM: 5.5, patchScaleM: 60,
    streamRadiusM: 190, flyFadeM: [100, 230],
    minGapM: 0.9, layer: habitat('javaThicket', 50, [2350, 2450, 2900, 3100], ANY, [4, 9, 2.4], 0.5, 0.14, 'brush') },
  { ...CARPET, arm: 'gpFeath', species: 'featherBush', name: 'Mountain Wormwood', ...size(1.3), spacingM: 5, patchScaleM: 34,
    streamRadiusM: 150, flyFadeM: [80, 190],
    minGapM: 0.7, layer: habitat('javaFeather', 50, [2350, 2450, 2900, 3100], ANY, [4, 10, 2], 0.5, 0.08, 'brush') },
  { ...CARPET, arm: 'gpPurple', species: 'purpleBush', name: 'Princess Flower', ...size(1.5), spacingM: 26, patchScaleM: 50, cap: 16, streamRadiusM: 200,
    layer: habitat('javaPurple', 48, [2350, 2450, 2900, 3100], ANY, [1, 2, 2], 0.25, 0.01, 'brush') },
  { ...SHRUB, arm: 'gpGinger', species: 'ginger', name: 'Torch Ginger', ...size(2.6), spacingM: 20, patchScaleM: 50, cap: 50,
    layer: habitat('javaGinger', 28, [0, 20, 1200, 1500], ANY, [2, 7, 2.6], 0.42, 0.05) },
  { ...SHRUB, arm: 'gpBamboo', species: 'bamboo', name: 'Giant Bamboo', ...size(13), spacingM: 60, patchScaleM: 110, cap: 24, streamRadiusM: 1500,
    flyFadeM: [900, 1800], farCellPx: 256, minGapM: 5, latticeM: 24, footK: 0.1,
    layer: habitat('javaBamboo', 30, [0, 30, 1500, 1800], ANY, [1, 4, 8], 0.42, 0.05) },
  { ...SHRUB, arm: 'gpBanana', species: 'banana', name: 'Banana', ...size(4.5), spacingM: 30, patchScaleM: 70, cap: 50, streamRadiusM: 900,
    flyFadeM: [400, 900], minGapM: 1.8, footK: 0.1,
    layer: habitat('javaBanana', 24, [0, 15, 1300, 1700], ANY, [2, 7, 3.5], 0.45, 0.04) },
  { ...SHRUB, arm: 'gpTaro', species: 'taro', name: 'Water Taro', ...size(1.3), spacingM: 14, patchScaleM: 24, cap: 90,
    layer: habitat('javaTaro', 14, [0, 5, 1200, 1500], WET, [3, 10, 1.8], 0.45, 0.02) },
  { ...CROP_ROW, arm: 'gpCabbage', species: 'cabbage', name: 'Cabbage', ...size(0.4), farm: { crop: 'cabbage', stepM: 0.62 } },
  { ...CROP_ROW, arm: 'gpPotato', species: 'potato', name: 'Potato', ...size(0.55), farm: { crop: 'potato', stepM: 0.6 } },
  { ...CROP_ROW, arm: 'gpLeek', species: 'leek', name: 'Leek', ...size(0.55), farm: { crop: 'leek', stepM: 0.4 } }
];
