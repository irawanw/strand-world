/* strandGroveProbe.ts - `__STRAND.groveDump`: where a planted grove/shrub KIND
 * actually stands, next to where the camera is, plus the light and lens a sheet
 * needs to frame it (TE1, planner 12:08: "per kind, the nearest instance at eye
 * level, at a distance that fills ~60 % of the frame, with the sun from the side
 * or behind the camera"). The kind sheet tool is the only caller; it boots one
 * page per kind, asks this, moves the camera with `setPose`, and shoots.
 *
 * Reads only: the veg streams' cached records (an instance in the cache IS an
 * instance the walk packed and the GPU draws, so the answer is what the frame
 * shows), `U.uSunDir` and the camera's vertical fov. Nothing is written, nothing
 * is allocated beyond the rows, and no system is asked to rebuild.
 * How to change safely: `name` matches the way `?ezSolo=` matches a variant -
 * preset file name, lower case, spaces as underscores - so a sheet asking for
 * `bush_1` gets the shrub the same URL would isolate. */
import type { App } from './App';
import { U } from '../render/shared/uniforms';

/** One planted instance, as the sheet frames it: where it stands, how tall it was
 * PLANTED (the preset mesh height x this instance's own scale), and how far it is
 * from the camera it was asked about. */
export interface GrovePlace {
  x: number; z: number; scale: number; h: number; name: string; d: number;
}

export interface GroveDump {
  rows: GrovePlace[];
  /** the sun: x, y, z. Its XZ angle is where the camera should stand. */
  sun: number[];
  /** the camera's vertical fov, in degrees - the other half of the distance rule. */
  fov: number;
  /** the hour, so a sheet that moves the camera KEEPS the light it reviewed. */
  tHours: number;
}

/** Every stream that knows where its kind stands (`nearestPlace`, on the veg
 * streams) answers; the rest are skipped. */
export function groveDumpApi(app: App, name: string, x: number, z: number, limit: number): GroveDump {
  return {
    rows: app.systems.flatMap(
      (s) => (s as { nearestPlace?: (n: string, x: number, z: number, l: number) => GrovePlace[] })
        .nearestPlace?.(name, x, z, limit) ?? []
    ),
    sun: [U.uSunDir.value.x, U.uSunDir.value.y, U.uSunDir.value.z],
    fov: app.camera.fov,
    tHours: app.params.timeOfDay * 24
  };
}
