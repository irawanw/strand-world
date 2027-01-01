/* trees.ts - catalog DATA: kind names and their URL aliases. Arch check deliberately excludes
 * catalog/ from the "species names in code" count: a kind is data, not a code branch. */
export const TREE_KIND_ALIASES: Readonly<Record<string, 'broadleaf' | 'conifer'>> = {
  oak: 'broadleaf',
  pine: 'conifer',
  broadleaf: 'broadleaf',
  conifer: 'conifer',
};

/** The URL switch that picks the grown broadleaf stand (`?<key>=sotm`, `=0` off). */
export const GROWN_TREE_QUERY_KEY = 'oak';

/** ProcThreeTree (threejs-tree-gen) species preset names - the pt adapter's
 * species DATA (PT.1; a new species is a catalog row here, never a code branch).
 * PT.10d: the meadow mix. Keys are the names groundCover.ts uses; the VALUES are
 * the TreeGen species strings, and this file is the one place allowed to say
 * them (tools/arch_check.mjs species rule). */
export const PT_SPECIES_PRESETS = {
  englishOak: 'English Oak',
  // PT.10d meadow mix: scrubs, flowers, ferns (same worker path as the oak).
  scrubDwarf: 'Dwarf Birch',
  scrubTall: 'Downy Birch',
  juniperLow: 'Flaky Juniper',
  lupine: 'Large-leaved Lupine',
  fireweed: 'Fireweed',
  bracken: 'Bracken',
  ladyFern: 'Lady Fern',
  oxeye: 'Oxeye Daisy',
  milfoil: 'Common Yarrow',
  marigold: 'Marsh Marigold',
  heather: 'Common Heather',
  hazel: 'Common Hazel',
  // PT.12 CP6: tall tussock grasses (same ground-plant pipeline as heather).
  tussockWet: 'Tufted Hairgrass',
  tussockDry: 'Wavy Hair-grass',
  fescueDry: 'Sheep Fescue',
  reedWet: 'Common Reed',
  // Scottish trees, bushes and flowers (rows: catalog/scottishPlants.ts)
  pineScots: 'Scots Pine',
  birchSilver: 'Silver Birch',
  rowan: 'European Rowan',
  alder: 'Black Alder',
  willowGrey: 'Grey Willow',
  ash: 'Narrow-leaved Ash',
  spruceSitka: 'Sitka Spruce',
  holly: 'English Holly',
  gorse: 'Western Gorse',
  blackthorn: 'Blackthorn',
  dogRose: 'Dog Rose',
  broom: 'Spanish Broom',
  blaeberry: 'Bilberry',
  bluebell: 'English Bluebell',
  thistle: 'Spear Thistle',
  flagIris: 'Yellow Flag Iris',
  poppyField: 'Common Poppy',
  daffodil: 'Wild Daffodil',
  // Java: forest trees (config/habitat/javaMix.ts) and plants (catalog/javaPlants.ts)
  sheOak: 'Desert Oak',
  cantigi: 'Andean Polylepis',
  redCrown: 'Himalayan Rhododendron',
  youngSheOak: 'Humboldt Willow',
  treeFern: 'Silver Tree Fern',
  mango: 'Mango',
  banyan: 'Indian Banyan',
  rainbowGum: 'Rainbow Eucalyptus',
  coconut: 'Coconut Palm',
  edelweiss: 'Edelweiss',
  brackenTall: 'Bracken',
  fountainGrass: 'Fountain Grass',
  silverGrass: 'Chinese Silver Grass',
  bamboo: 'Giant Bamboo',
  banana: 'Banana',
  ginger: 'Torch Ginger',
  nestFern: 'Bird’s Nest Fern',
  taro: 'Giant Water Taro',
  cabbage: 'Cabbage',
  potato: 'Potato',
  leek: 'Leek',
  greenThicket: 'Northern Spicebush',
  featherBush: 'Rosemary',
  purpleBush: 'Princess Flower'
} as const;
