/* famous.ts - the famous place a point belongs to.
 * Purpose: a place's own sky, smoke, stairs and grove (config/placeScenes.ts) hold for its whole country, not only for
 *   a visitor who came by its name.
 * Inputs: a point on Earth. Outputs: famousNear -> the place's name and where it lies from there, local metres, or null.
 * How to change safely: pure; only places with a scene count. */
import { GLOBE_PLACES } from '../../config/globePlaces';
import { PLACE_SCENES } from '../../config/placeScenes';
import { localOf, type GeoPoint } from './place';

const REACH_M = 15000;

export function famousNear(at: GeoPoint): { name: string; x: number; z: number } | null {
  for (const p of GLOBE_PLACES) {
    const d = PLACE_SCENES[p.name] && localOf(at, p);
    if (d && Math.hypot(d.x, d.z) < REACH_M) return { name: p.name, ...d };
  }
  return null;
}
