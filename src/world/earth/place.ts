/* place.ts - the flat local frame of a place on Earth and the elevation tiles under it.
 * Purpose: longitude/latitude <-> the game's metres, and tiles -> a grid of metres.
 * Inputs: a GeoPoint (the anchor, at local 0, 0); a GridSpec; tiles as metre grids (earthTiles.ts).
 * Outputs: placeFromQuery, tilesFor (which tiles cover a grid), resample (the grid, metres).
 * Invariants: pure, no fetch, no three.js. Local metres, +X east, +Z south; one scale for the whole
 *   frame, the anchor's (web mercator is a plain stretch of it). A grid point's height depends on its
 *   own position alone, so two grids that share points agree there. Same cubic kernel and texel centres
 *   as tools/bake_dem.mjs (place.test.ts compares the two).
 * How to change safely: every window of one journey must keep the same anchor. */

export interface GeoPoint { readonly lon: number; readonly lat: number }
/** Pixels a side of an elevation tile. */
export const TILE_PX = 512;
/** A square grid: texels a side, metres per texel, local centre, and the tile zoom it is read from. */
export interface GridSpec { readonly n: number; readonly cellM: number; readonly cx: number; readonly cz: number; readonly zoom: number }
export interface TileRange { readonly zoom: number; readonly x0: number; readonly y0: number; readonly cols: number; readonly rows: number }
/** Tiles row by row; null = open sea or no data. */
export type Tiles = readonly (Float32Array | null)[];

/** Web mercator ends here. */
const MAX_LAT = 84;
const EARTH_M = 2 * Math.PI * 6378137;
const rad = (d: number): number => (d * Math.PI) / 180;

/** `?at=lat,lon` (the order every map site copies), or null. */
export function placeFromQuery(search: string): GeoPoint | null {
  const v = new URLSearchParams(search).get('at')?.split(',').map(Number);
  if (!v || v.length !== 2 || !v.every(Number.isFinite)) return null;
  const [lat, lon] = v as [number, number];
  return Math.abs(lat) <= MAX_LAT && Math.abs(lon) <= 180 ? { lon, lat } : null;
}

/** The anchor in world pixels of a zoom, and world pixels per metre of ground. */
function frame(p: GeoPoint, zoom: number): { x: number; y: number; perM: number } {
  const px = 2 ** zoom * TILE_PX;
  return {
    x: ((p.lon + 180) / 360) * px,
    y: (0.5 - Math.asinh(Math.tan(rad(p.lat))) / (2 * Math.PI)) * px,
    perM: px / (EARTH_M * Math.cos(rad(p.lat)))
  };
}

/** Longitude and latitude of a local point. */
export function geoAt(p: GeoPoint, x: number, z: number): GeoPoint {
  const f = frame(p, 0), lon = ((f.x + x * f.perM) / TILE_PX) * 360 - 180;
  const lat = Math.atan(Math.sinh((0.5 - (f.y + z * f.perM) / TILE_PX) * 2 * Math.PI)) * 180 / Math.PI;
  return { lon: ((lon + 540) % 360 + 360) % 360 - 180, lat };
}

/** Local metres of a point, seen from an anchor: the other way round than geoAt. */
export function localOf(anchor: GeoPoint, p: GeoPoint): { x: number; z: number } {
  const a = frame(anchor, 0), b = frame(p, 0);
  return { x: (b.x - a.x) / a.perM, z: (b.y - a.y) / a.perM };
}

/** The tiles under a grid. `x0` may be negative or past the last column: wrap it (tileColumn). */
export function tilesFor(p: GeoPoint, g: GridSpec): TileRange {
  const f = frame(p, g.zoom), half = (g.n * g.cellM / 2) * f.perM + 2, x = f.x + g.cx * f.perM, y = f.y + g.cz * f.perM;
  const x0 = Math.floor((x - half) / TILE_PX), y0 = Math.floor((y - half) / TILE_PX);
  return { zoom: g.zoom, x0, y0, cols: Math.floor((x + half) / TILE_PX) - x0 + 1, rows: Math.floor((y + half) / TILE_PX) - y0 + 1 };
}
/** The Earth is round: a column past the date line is the first one on the other side. */
export const tileColumn = (x: number, zoom: number): number => ((x % 2 ** zoom) + 2 ** zoom) % 2 ** zoom;

/** Four Catmull-Rom weights and the first index for each texel along one axis. */
function axis(g: GridSpec, centreM: number, anchorPx: number, perM: number, originPx: number): { at: Int32Array; w: Float64Array } {
  const at = new Int32Array(g.n), w = new Float64Array(g.n * 4);
  for (let i = 0; i < g.n; i++) {
    const q = anchorPx + (centreM + (i + 0.5 - g.n / 2) * g.cellM) * perM - originPx, b = Math.floor(q), t = q - b;
    at[i] = b - 1;
    w[i * 4] = ((2 - t) * t - 1) * t / 2;
    w[i * 4 + 1] = ((3 * t - 5) * t * t + 2) / 2;
    w[i * 4 + 2] = ((4 - 3 * t) * t + 1) * t / 2;
    w[i * 4 + 3] = (t - 1) * t * t / 2;
  }
  return { at, w };
}

export function resample(p: GeoPoint, g: GridSpec, r: TileRange, tiles: Tiles): Float32Array {
  const f = frame(p, g.zoom), W = r.cols * TILE_PX, H = r.rows * TILE_PX, n = g.n;
  const ax = axis(g, g.cx, f.x, f.perM, r.x0 * TILE_PX), ay = axis(g, g.cz, f.y, f.perM, r.y0 * TILE_PX);
  const mosaic = new Float32Array(W * H);
  tiles.forEach((t, k) => {
    if (!t) return;
    const o = Math.floor(k / r.cols) * TILE_PX * W + (k % r.cols) * TILE_PX;
    for (let y = 0; y < TILE_PX; y++) mosaic.set(t.subarray(y * TILE_PX, (y + 1) * TILE_PX), o + y * W);
  });
  const rows = new Float32Array(n * H), out = new Float32Array(n * n);
  for (let y = 0; y < H; y++) for (let i = 0; i < n; i++) {
    const a = y * W + ax.at[i]!, k = i * 4;
    rows[y * n + i] = mosaic[a]! * ax.w[k]! + mosaic[a + 1]! * ax.w[k + 1]! + mosaic[a + 2]! * ax.w[k + 2]! + mosaic[a + 3]! * ax.w[k + 3]!;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = ay.at[j]! * n + i, k = j * 4;
    out[j * n + i] = rows[a]! * ay.w[k]! + rows[a + n]! * ay.w[k + 1]! + rows[a + 2 * n]! * ay.w[k + 2]! + rows[a + 3 * n]! * ay.w[k + 3]!;
  }
  return out;
}
