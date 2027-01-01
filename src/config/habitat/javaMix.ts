/* javaMix.ts - DATA: the woods of Java, from the coconut coast to the she-oaks under the craters.
 * Purpose: the tree list and wood rows of the `indonesia` habitat (config/habitat/regions.ts).
 * Inputs: none. Outputs: JAVA_TREES, JAVA_WOODS, JAVA_WOOD_RULE, JAVA_LONE_TREE, JAVA_CANOPY_KEEP.
 * Where the numbers come from: the zones published for Bromo Tengger Semeru: hill forest 750-1500 m,
 *   mountain forest 1500-2400 m with tree ferns, above it she-oak and cantigi, a low twisted tree with red young leaves, up to the tree line near 3000 m.
 *   WHERE trees stand comes from the satellite cover map; this file says which trees.
 * How to change safely: weights follow JAVA_TREES' order; every form is one ~67 MB far-picture layer. */
import type { FieldTree, WoodRule, WoodType } from './woodMix';

export const JAVA_TREES: readonly FieldTree[] = [
  { species: 'sheOak', heightM: 17, forms: 1, leaf: [0.62, 1.05, 0.95] },
  { species: 'cantigi', heightM: 8.5, forms: 2, leafM: 0.115, leaf: [0.68, 0.52, 0.3], bark: [0.3, 0.36, 0.42] },
  { species: 'treeFern', heightM: 6, forms: 1, leaf: [0.62, 0.5, 0.6] },
  { species: 'mango', heightM: 14, forms: 1, leaf: [0.42, 0.7, 0.55] },
  { species: 'banyan', heightM: 17, forms: 1 },
  { species: 'rainbowGum', heightM: 24, forms: 1 },
  { species: 'coconut', heightM: 16, forms: 1 },
  { species: 'redCrown', heightM: 6.5, forms: 1, leafM: 0.1, leaf: [0.5, 1, 0.3] },
  { species: 'youngSheOak', heightM: 12, forms: 1, leaf: [0.9, 0.95, 0.46] }
];
/** [she-oak, cantigi, tree fern, round evergreen, banyan, tall gum, coconut, red crown, young she-oak] */
export const JAVA_WOODS: readonly WoodType[] = [
  { name: 'open land (a lone tree)', mix: [2, 1.5, 0, 0.2, 0, 0, 0, 0.12, 2] },
  { name: 'high casuarina forest', mix: [5, 1.4, 0, 0, 0, 0, 0, 0.15, 5], dense: 2.4 },
  { name: 'cantigi thicket', mix: [0.2, 4, 0, 0, 0, 0, 0, 0.45, 8], dense: 7 },
  { name: 'mountain rain forest', mix: [1.2, 0.5, 3, 4, 0, 0, 0, 0, 0] },
  { name: 'lowland rain forest', mix: [0, 0, 0.6, 4, 2, 3, 0.5, 0, 0] },
  { name: 'coconut grove', mix: [0, 0, 0, 0.8, 0.2, 0, 9, 0, 0] },
  { name: 'village garden', mix: [0, 0.5, 0, 4, 0.6, 0.3, 3, 0, 0] }
];
export const JAVA_WOOD_RULE: WoodRule = {
  realHeight: true,
  heightM: [5, 150, 800, 1400, 2000, 2600, 3200],
  share: [0.35, 0.5, 0.6, 0.65, 0.5, 0.3, 0],
  types: [
    [0, 0, 0, 1, 5, 0.8, 2], // she-oak
    [0, 0, 0, 1, 4, 8, 8], // cantigi
    [0, 1, 5, 8, 0, 0, 0], // mountain rain forest
    [3, 8, 6, 1, 0, 0, 0], // lowland rain forest
    [9, 3, 0, 0, 0, 0, 0], // coconut
    [3, 4, 2, 0, 0, 0, 0] // garden
  ],
  outlineM: 900, standM: 420, noiseMean: 0.5, noiseSd: 0.12, edge: 0.03, canopy: 0.3, steepDeg: 47
};
export const JAVA_LONE_TREE = 0.012;
export const JAVA_CANOPY_KEEP = 0.92;
