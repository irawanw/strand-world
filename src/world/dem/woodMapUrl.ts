/* woodMapUrl.ts - loads the surveyed wood map that belongs to the shipped height window.
 * Purpose: assets/wood/<window>.bin (tools/bake_wood_map.mjs) as bytes for the site workers.
 * Inputs: DEM_V1.window. Outputs: woodMapBytes(), null when the window has no survey or the fetch fails
 *   (the site rule then plants by height, config/habitat/woodMix.ts WOOD_RULE).
 * How to change safely: a new surveyed window is a new file; nothing here names one. */
import { DEM_V1 } from '../../config/dem';

const MAPS = import.meta.glob<string>('../../../assets/wood/*.bin', { query: '?url', import: 'default', eager: true });

export async function woodMapBytes(): Promise<ArrayBuffer | null> {
  const url = Object.entries(MAPS).find(([p]) => p.endsWith(`/${DEM_V1.window}.bin`))?.[1];
  if (!url) return null;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.arrayBuffer();
  } catch (e) { console.warn(`[pt] wood map failed, planting by height: ${String(e)}`); return null; }
}
