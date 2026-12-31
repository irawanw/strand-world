/* flowerSurfaces.ts - which LIVE near-head flower surface a PT (TreeGen) species
 * borrows, keyed by its TreeGen recipe name. Catalog DATA (SCALE_ARCHITECTURE 4.4:
 * species names live here only); veg/pt/flowerPanels.ts paints the named surface
 * into that species' leaf atlas in the PT worker.
 * How to change safely: add a row, then shoot the species in the flower lab at
 * L0/L1 and compare with our live head (bench/review/daisy_head_vs_ref.png). */

/** A live surface a cheap flower can wear: 'daisyRay' = the near daisy's ray
 * strap + disc paint (forbHead.frag.glsl). */
export type FlowerSurface = 'daisyRay';

/** TreeGen recipe name -> the surface it wears. */
export const FLOWER_SURFACE_OF: Readonly<Record<string, FlowerSurface>> = {
  'Oxeye Daisy': 'daisyRay'
};
