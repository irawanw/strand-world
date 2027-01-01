/* placeLook.ts - gives the ground and the sky the look of the place the player is in.
 * Purpose: rock kind, how steep bare rock starts, the height bands, the clouds, fog and haze base of a journey.
 * Inputs: the ground (its anchor and band scale), the ground height where the player arrives.
 * Outputs: applyPlaceLook writes TERRAIN_TSL.place/placeRock, CLOUD_LAB_V1.originY, HAZE_V1.baseY and LIGHT_V1.fogBaseY.
 * Invariants: uniforms only, no shader is built again; the home country gets the values the shaders were tuned with.
 * How to change safely: numbers live in the habitat's row (config/habitat/regions.ts). */
import { CLOUD_LAB_V1 } from '../../config/cloudLab';
import { famousNear } from '../../world/earth/famous';
import { PLACE_SCENES } from '../../config/placeScenes';
import { HAZE_V1 } from '../../config/haze';
import { LIGHT_V1 } from '../../config/lighting';
import { SKY_V1 } from '../../config/sky';
import { PLACE_LIGHT } from '../light';
import { habitatOf } from '../../config/habitat/regions';
import type { DemMap } from '../../world/dem/demMap';
import { setPlaceAir } from '../clouds/screen/valleyFog';
import { groundSlice } from '../tsl/groundSurfaceTsl';
import { applyLandColours } from '../tsl/landLookTsl';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';

/** Cloud, haze and fog base above the ground of the home country, metres; and how high ground may be before the clouds rise with it. */
const CLOUD_OVER_M = CLOUD_LAB_V1.originY, HAZE_OVER_M = HAZE_V1.baseY, FOG_OVER_M = LIGHT_V1.fogBaseY, LOWLAND_M = 300;

/** The famous place round the point the ground's frame is anchored at (`?at=`). */
function anchored(dem: DemMap | null): PlaceHere {
  return (dem && famousNear(dem.header)) ?? { x: 0, z: 0 };
}
/** A place by name and where its point lies in the frame, metres. */
export interface PlaceHere { readonly name?: string | undefined; readonly x: number; readonly z: number }
const HOME_CLOUDS = { ...CLOUD_LAB_V1 }, HOME_SKY = { ...SKY_V1 }, HOME_HAZE = { ...HAZE_V1 }, HOME_FOG = LIGHT_V1.fogDensity;

export function applyPlaceLook(dem: DemMap | null, groundM: number, here: PlaceHere = anchored(dem)): void {
  const g = habitatOf(dem).ground, r = g.rock;
  TERRAIN_TSL.place.value.set(dem?.land?.bandScale ?? 1, g.bareShiftDeg, r.bedded ? 1 : 0, g.soilLess);
  TERRAIN_TSL.placeRock.value.set(groundSlice(r.scan), r.mean, r.sd, r.lum);
  applyLandColours(g.colours, g.ashFromM, g.grassTall);
  const up = Math.max(0, groundM - LOWLAND_M);
  const scene = PLACE_SCENES[here.name ?? ''], c = scene?.clouds;
  Object.assign(CLOUD_LAB_V1, c ? { family: c.family, density: c.density, shade: c.shade, scattering: c.glow ?? HOME_CLOUDS.scattering,
    originX: here.x + c.x, originY: c.y, originZ: here.z + c.z }
    : { family: HOME_CLOUDS.family, density: HOME_CLOUDS.density, shade: HOME_CLOUDS.shade, scattering: HOME_CLOUDS.scattering,
      originX: HOME_CLOUDS.originX, originY: CLOUD_OVER_M + up, originZ: HOME_CLOUDS.originZ });
  setPlaceAir(scene ?? {}, here);
  const air = scene?.air;
  PLACE_LIGHT.sun = air?.sun ?? [1, 1, 1]; PLACE_LIGHT.fill = air?.fill ?? 1;
  Object.assign(SKY_V1, { turbidity: air?.turbidity ?? HOME_SKY.turbidity, rayleigh: air?.rayleigh ?? HOME_SKY.rayleigh,
    mieCoefficient: air?.mie ?? HOME_SKY.mieCoefficient, skyExposure: air?.skyK ?? HOME_SKY.skyExposure,
    latitudeDeg: air?.latitudeDeg ?? HOME_SKY.latitudeDeg });
  HAZE_V1.sigma0 = HOME_HAZE.sigma0 * (air?.haze ?? 1);
  LIGHT_V1.fogDensity = HOME_FOG * (air?.haze ?? 1);
  // thick air lies on the country it belongs to, a plateau too
  HAZE_V1.baseY = HAZE_OVER_M + up;
  LIGHT_V1.fogBaseY = FOG_OVER_M + up;
}
