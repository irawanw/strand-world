/* globePlaces.ts - the places the start globe offers by name.
 * Purpose: one click to a famous landscape; any other spot is picked on the globe itself.
 * Units: degrees, latitude north and longitude east positive. `home` is the baked map (`?at=home`), `start` the place a plain link opens at
 *   (index.html names it too; globePlaces.test.ts holds the two together).
 * How to change safely: any point on land works; without a `stand` the game picks gentle ground near it
 *   (world/earth/startSpot.ts). */
export interface GlobePlace { readonly name: string; readonly lat: number; readonly lon: number; readonly home?: true; readonly start?: true;
  /** a scouted spot to arrive at: metres east (x) and south (z) of the point, and the heading */
  readonly stand?: PlaceStand }
/** `pitch`, `fovDeg` and `hour` are those of the photo the spot is known by. */
export interface PlaceStand { readonly x: number; readonly z: number; readonly yaw: number; readonly pitch?: number;
  readonly fovDeg?: number; readonly hour?: number }

export const GLOBE_PLACES: readonly GlobePlace[] = [
  { name: 'Loch Leven, Scotland', lat: 56.6662, lon: -5.1929, home: true, stand: { x: -1800.5, z: -4040.6, yaw: 2.963, pitch: -0.05 } },
  { name: 'Mount Bromo, Indonesia', lat: -7.9425, lon: 112.953, start: true,
    stand: { x: -204, z: -4226, yaw: 3.017, pitch: -0.225, fovDeg: 57.4, hour: 7.05 } },
  { name: 'Mount Fuji, Japan', lat: 35.3606, lon: 138.7274 },
  { name: 'Everest, Nepal', lat: 27.9881, lon: 86.925 },
  { name: 'Matterhorn, Alps', lat: 45.9763, lon: 7.6586 },
  { name: 'Lofoten, Norway', lat: 67.93, lon: 13.09 },
  { name: 'Kilimanjaro, Tanzania', lat: -3.0674, lon: 37.3556 },
  { name: 'Grand Canyon, USA', lat: 36.107, lon: -112.113 },
  { name: 'Yosemite, USA', lat: 37.745, lon: -119.593 },
  { name: 'Machu Picchu, Peru', lat: -13.1631, lon: -72.545 },
  { name: 'Milford Sound, New Zealand', lat: -44.6414, lon: 167.8974 }
];

/** The address of a place: nothing for the one a plain link opens at. */
export const addressOf = (p: Pick<GlobePlace, 'lat' | 'lon' | 'home' | 'start'>): string =>
  p.start ? '' : p.home ? '?at=home' : `?at=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;

/** The scouted stand of the place a link names; null for any other spot on Earth. */
export const standNear = (at: { lat: number; lon: number }): PlaceStand | null =>
  GLOBE_PLACES.find((p) => Math.hypot(p.lat - at.lat, p.lon - at.lon) < 1e-3)?.stand ?? null;
