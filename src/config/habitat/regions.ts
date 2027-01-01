/* regions.ts - DATA: which habitat grows at a place on Earth.
 * Purpose: the ONE lookup between a place and what lives there. Every place without a row gets Scotland.
 * Inputs: longitude, latitude (degrees). Outputs: habitatAt -> a Habitat; HABITATS, the rows.
 * Invariants: no system names a habitat; it asks habitatAt. A site record stores the species as its place in
 *   the row's own `trees` / `plants`, so one page shows one habitat at a time: where it arrived.
 * How to change safely: add a row to HABITATS and a rule to habitatAt. Still shared by all places:
 *   blade grass and soil colours. */
import { VOLCANIC_RILLS, type RillTuning } from '../ground/erosion';
import { JAVA_PLANTS } from '../../catalog/javaPlants';
import { GROUND_SPECIES, type GroundSpeciesSpec } from './compositions/groundCover';
import { JAVA_CANOPY_KEEP, JAVA_LONE_TREE, JAVA_TREES, JAVA_WOOD_RULE, JAVA_WOODS } from './javaMix';
import { CANOPY_KEEP, FIELD_TREES, LONE_TREE, WOOD_RULE, WOOD_TYPES, type FieldTree, type WoodRule, type WoodType } from './woodMix';

/** What steep ground is made of. `mean`, `sd`, `lum`: height and brightness of the scan, measured off the pack. */
export interface GroundLook {
  readonly rock: { readonly scan: string; readonly mean: number; readonly sd: number; readonly lum: number;
    /** level layers with turf between them (the scan's own green marks it) */
    readonly bedded: boolean };
  /** bare rock starts this much steeper than at home, degrees */
  readonly bareShiftDeg: number;
  /** the blades on gentle ground stand this much taller than at home */
  readonly grassTall: number;
  /** open soil between the grass is rarer by this (the soil field runs about -0.5..0.5) */
/** bare ash above this, metres; absent = turf climbs to the rock bands */
  readonly ashFromM?: number;
  readonly soilLess: number;
  readonly colours: LandColours;
  /** rain gullies the survey is too coarse for; absent = the survey's own are enough */
  readonly rills?: RillTuning;
}
/** The colours of a place, linear light, off its satellite photos (tools/bake_cover_seasons.py writes the measured ones
 * beside the cover map: assets/cover/<name>.colours.json). */
export interface LandColours {
  /** factor on the blades' and the painted turf's own green; the same on dry savanna */
  readonly turfGreen: readonly [number, number, number];
  readonly turfDry: readonly [number, number, number];
  /** factor on the turf past the last trees: forest seen from so far away that no tree is drawn */
  readonly farWood: readonly [number, number, number];
  /** factor on turf of steep walls, which carry low dark scrub */
  readonly steepTurf: readonly [number, number, number];
  /** old sand in its dark and light sheets, fresh ash */
  readonly sandDark: readonly [number, number, number];
  readonly sandLight: readonly [number, number, number];
  readonly ash: readonly [number, number, number];
  /** the bare edge of a gully's rib */
  readonly ribEdge: readonly [number, number, number];
}
const HOME_COLOURS: LandColours = { turfGreen: [1, 1, 1], turfDry: [1, 1, 1], farWood: [1, 1, 1], steepTurf: [1, 1, 1],
  sandDark: [0.062, 0.057, 0.051], sandLight: [0.105, 0.09, 0.073], ash: [0.038, 0.036, 0.034], ribEdge: [0.072, 0.068, 0.061] };
/** Tengger: hills 0.058 0.083 0.050, savanna 0.080 0.069 0.051, sand sea 0.074 0.070 0.070, north floor 0.087 0.074 0.059,
 * the turf a step greener: the photos people know it by are from the wet months. */
const TENGGER_COLOURS: LandColours = { turfGreen: [1.2, 1.06, 0.84], turfDry: [1.14, 1.06, 0.78], farWood: [0.3, 0.27, 0.62], steepTurf: [0.5, 0.58, 0.56],
  sandDark: [0.046, 0.041, 0.034], sandLight: [0.071, 0.061, 0.046], ash: [0.043, 0.041, 0.039], ribEdge: [0.066, 0.064, 0.044] };
export interface Habitat {
  readonly name: 'scotland' | 'indonesia';
  /** the forest's species; site records and wood mixes count in this order */
  readonly trees: readonly FieldTree[];
  /** which woods stand where, by height */
  readonly woodRule: WoodRule;
  /** which trees make each wood */
  readonly woodTypes: readonly WoodType[];
  /** chance of a lone tree on open land; share of tree sites a full canopy fills */
  readonly loneTree: number;
  readonly canopyKeep: number;
  /** shrubs, herbs and flowers (render/ground/groundSystem.ts) */
  readonly plants: readonly GroundSpeciesSpec[];
  /** the meadow flowers of render/veg/forbSystem.ts grow here */
  readonly meadowFlowers: boolean;
  readonly ground: GroundLook;
}
export const HABITATS = {
  scotland: {
    name: 'scotland', trees: FIELD_TREES, woodRule: WOOD_RULE, woodTypes: WOOD_TYPES, loneTree: LONE_TREE, canopyKeep: CANOPY_KEEP,
    plants: GROUND_SPECIES, meadowFlowers: true,
    ground: { rock: { scan: 'v_rocky_terrain_03', mean: 0.33, sd: 0.13, lum: 0.07, bedded: true }, bareShiftDeg: 0, soilLess: 0, grassTall: 1,
      colours: HOME_COLOURS }
  },
  // volcanoes: turf holds on slopes of 45 degrees, and what is bare is loose ash and lava, never level beds
  indonesia: {
    name: 'indonesia', trees: JAVA_TREES, woodRule: JAVA_WOOD_RULE, woodTypes: JAVA_WOODS, loneTree: JAVA_LONE_TREE, canopyKeep: JAVA_CANOPY_KEEP,
    plants: JAVA_PLANTS, meadowFlowers: false,
    ground: { rock: { scan: 'v_rocks_ground_02', mean: 0.382, sd: 0.162, lum: 0.16, bedded: false }, bareShiftDeg: 48, soilLess: 0.3,
      grassTall: 1.5, ashFromM: 2980, colours: TENGGER_COLOURS, rills: VOLCANIC_RILLS }
  }
} as const satisfies Record<string, Habitat>;

/** Boxes [west, south, east, north], degrees; the first that holds the point wins, Scotland everywhere else. */
const WHERE: readonly { readonly box: readonly [number, number, number, number]; readonly habitat: keyof typeof HABITATS }[] = [
  { box: [94, -11.5, 141.5, 7], habitat: 'indonesia' }
];
export type HabitatName = keyof typeof HABITATS;
export const habitatNamed = (name: HabitatName): Habitat => HABITATS[name];
/** The habitat of a ground window: where its journey arrived. */
export const habitatOf = (dem: { header: { lon: number; lat: number } } | null | undefined): Habitat =>
  habitatAt(dem?.header.lon ?? 0, dem?.header.lat ?? 0);
export function habitatAt(lon: number, lat: number): Habitat {
  const w = WHERE.find(({ box: [w0, s0, e0, n0] }) => lon >= w0 && lon <= e0 && lat >= s0 && lat <= n0);
  return HABITATS[w?.habitat ?? 'scotland'];
}
