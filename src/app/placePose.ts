/* placePose.ts - the first pose at a place opened by `?at=lat,lon`.
 * Purpose: nobody scouted that place, so stand on a gentle dry spot near it (world/earth/startSpot.ts),
 *   or on the scouted one of config/globePlaces.ts.
 * Inputs: the ground, the pose the game would open with. Outputs: the pose to use.
 * Invariants: the shipped map, and any link that carries its own camera, keep their pose.
 * How to change safely: DEM_V1.window is 'place' only after loadDem.ts really got the place's ground. */
import { pageSearch } from '../core/pageSearch';
import { DEM_V1 } from '../config/dem';
import { GLOBE_PLACES, type PlaceStand } from '../config/globePlaces';
import { placeFromQuery } from '../world/earth/place';
import { famousNear } from '../world/earth/famous';
import { findStart } from '../world/earth/startSpot';
import { openGrove } from '../world/grove';
import { openStairs } from '../world/stairs';
import { frameArrival } from './arrivalView';
import type { Pose } from './poses';

export function placePose(ground: { heightAt(x: number, z: number): number }, pose: Pose, linked: boolean): Pose {
  const at = linked || DEM_V1.window !== 'place' ? null : placeFromQuery(pageSearch());
  const known = at && GLOBE_PLACES.find((p) => Math.hypot(p.lat - at.lat, p.lon - at.lon) < 1e-3);
  const here = at && famousNear(at);
  openStairs(here?.name, here ?? { x: 0, z: 0 });
  openGrove(here?.name, here ?? { x: 0, z: 0 });
  const s: PlaceStand | null = at && (known?.stand ?? findStart((x, z) => ground.heightAt(x, z)));
  frameArrival(s?.fovDeg);
  return s ? { x: s.x, z: s.z, yaw: s.yaw, pitch: s.pitch ?? 0, timeOfDay: s.hour === undefined ? pose.timeOfDay : s.hour / 24 } : pose;
}
