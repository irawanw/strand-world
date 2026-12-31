/* groundTiles.ts - the baked ground tiles (tools/bake_ground_stones.py) as extra layers of the material arrays.
 * Purpose: stones with real shape and height on open soil; the terrain shader has no free texture slot, so
 *   they ride behind the pack's own layers.
 * Inputs: assets/ground/<id>_{albedo,detail}.webp, 1024 px. Outputs: GROUND_TILE_IDS (their order after
 *   MATERIAL_SLICE_IDS) and groundTileUrl().
 * How to change safely: append ids only; groundSurfaceTsl.ts finds a layer by its id. */
export const GROUND_TILE_IDS = ['g_earth', 'g_stones', 'g_moss'] as const;
const URLS = import.meta.glob<string>('../../../assets/ground/*.webp', { query: '?url', import: 'default', eager: true });
export function groundTileUrl(id: string, map: 'albedo' | 'detail'): string {
  const url = URLS[`../../../assets/ground/${id}_${map}.webp`];
  if (url === undefined) throw new Error(`ground tile ${id}_${map} is not in assets/ground`);
  return url;
}
