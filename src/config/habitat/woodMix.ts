/* woodMix.ts - DATA: which trees make which wood, and where each wood stands.
 * Purpose: the map-wide forest's species. A tree site asks world/scatter/woodMap.ts for its wood type and
 *   cover; the type's row here says which trees grow there.
 * Inputs: none. Outputs: FIELD_TREES (index = the site record's species), WOOD_TYPES (index = the type
 *   code in assets/wood/<window>.bin, tools/bake_wood_map.mjs), WOOD_RULE.
 * Where the numbers come from: the Native Woodland Survey of Scotland over the Loch Leven window (490
 *   woods, 14 % of the land): height bands and shares are measured there; the mix inside a wood follows
 *   the wood types' usual composition (birch leads, alder and willow on wet ground, oak low and dry).
 * How to change safely: weights inside a row are relative; keep FIELD_TREES' order (records store it). */
export interface FieldTree {
  /** PT_SPECIES_PRESETS key (catalog/trees.ts) */
  readonly species: string;
  /** mature height, m; the site's age scales it */
  readonly heightM: number;
  /** grown forms, one far-picture layer each (~67 MB) */
  readonly forms: number;
  /** linear colour gains on the species' own leaf and bark maps (near model and far picture read the
   *  same map). leaf = wanted / measured mean leaf colour, after the shared MESH_LEAF_V1.tint. */
  readonly leaf?: readonly [number, number, number];
  readonly bark?: readonly [number, number, number];
  /** leaf length, m, where the kit's own is too big for this tree (absent = the kit's); smaller = an airier crown */
  readonly leafM?: number;
  /** far picture's leaf brightness, measured near / far at 60 m (sun, t 8.4). Needles leave dark gaps the
   *  12 cm picture cells fill in, so a conifer's picture is too bright by that much; absent = 1. */
  readonly farGain?: number;
  /** grown by the stand tree's own recipe and forms (config/ptOak.ts, ptOakVariants.ts) */
  readonly ownForms?: boolean;
}
export const FIELD_TREES: readonly FieldTree[] = [
  { species: 'englishOak', heightM: 12, forms: 4, ownForms: true },
  { species: 'birchSilver', heightM: 12, forms: 2, leaf: [0.66, 0.67, 0.82] },
  { species: 'alder', heightM: 11, forms: 1, leaf: [1.68, 1.31, 1.5] },
  { species: 'willowGrey', heightM: 7, forms: 1, leaf: [0.52, 0.65, 0.32] },
  { species: 'ash', heightM: 14, forms: 1, leaf: [1.38, 1.47, 1.08] },
  { species: 'pineScots', heightM: 15, forms: 1, farGain: 0.8, leaf: [0.6, 0.68, 0.89], bark: [0.62, 0.86, 1.15] },
  { species: 'spruceSitka', heightM: 17, forms: 1, farGain: 0.53, leaf: [1.41, 1.04, 0.54] }
];
/** One weight per row of the habitat's tree list; here [oak, birch, alder, willow, ash, pine, spruce]. */
export type TreeWeights = readonly number[];
export interface WoodType {
  readonly name: string; readonly mix: TreeWeights;
  /** small trees stand closer than tall ones: factor on the cover the rule or the satellite gives; absent = 1 */
  readonly dense?: number;
}
export const WOOD_TYPES: readonly WoodType[] = [
  { name: 'open land (a lone tree)', mix: [1, 6, 1.5, 1.5, 0.7, 0.8, 0] },
  { name: 'upland birchwood', mix: [0.6, 8, 0.5, 0.4, 0.3, 0.3, 0] },
  { name: 'wet woodland', mix: [0, 2.5, 4.5, 3, 0.4, 0, 0] },
  { name: 'upland mixed ashwood', mix: [0.8, 2, 1.2, 0.5, 5.5, 0, 0] },
  { name: 'upland oakwood', mix: [6.5, 3, 0.2, 0, 0.3, 0, 0] },
  { name: 'native pinewood', mix: [0, 2.5, 0, 0, 0, 7.5, 0] },
  { name: 'conifer plantation', mix: [0, 0.8, 0, 0, 0, 0.8, 8.4] },
  { name: 'young or mixed wood', mix: [0.8, 6, 1, 1.2, 0.8, 0.4, 0] }
];

/** Woods where no survey exists: height decides how much of the land is wood and which types compete. */
export interface WoodRule {
  /** true: heightM is the real height above the sea; absent: above the local lowland */
  readonly realHeight?: boolean;
  /** site height, m, of each column below */
  readonly heightM: readonly number[];
  /** share of the land under wood */
  readonly share: readonly number[];
  /** per WOOD_TYPES row (from 1): its weight at those heights */
  readonly types: readonly (readonly number[])[];
  /** wood outlines and stand type: noise periods, m */
  readonly outlineM: number; readonly standM: number;
  /** mean and spread of the outline noise (turns a share into a cut), and the soft edge's width */
  readonly noiseMean: number; readonly noiseSd: number; readonly edge: number;
  /** canopy cover inside a wood */
  readonly canopy: number;
  /** trees hold on slopes up to this, degrees; absent = world/scatter/oakSites.ts STEEP_DEG */
  readonly steepDeg?: number;
}
export const WOOD_RULE: WoodRule = {
  heightM: [25, 75, 150, 250, 400, 600],
  share: [0.32, 0.46, 0.28, 0.14, 0.06, 0],
  types: [
    [29, 25, 34, 39, 32, 30], // birch
    [35, 13, 5, 1, 0, 0], // wet
    [8, 12, 9, 2, 0, 0], // ash
    [11, 9, 3, 0, 0, 0], // oak
    [1, 2, 2, 1, 0, 0], // pine
    [8, 21, 36, 42, 35, 20], // plantation
    [4, 4, 4, 6, 10, 10] // young
  ],
  outlineM: 900, standM: 420, noiseMean: 0.5, noiseSd: 0.12, edge: 0.03, canopy: 0.7
};
/** Chance that a site outside every wood still holds a lone tree (below the top of the rule's heights). */
export const LONE_TREE = 0.008;
/** A full canopy (cover 1) fills this share of the 5.5 m site grid. */
export const CANOPY_KEEP = 0.62;
