/* coverFile.ts - finds the satellite cover map under a ground window.
 * Purpose: assets/cover/<name>_<lat>_<lon>.bin (tools/bake_cover.mjs) for the ground worker.
 * Inputs: anchor, window centre. Outputs: coverFor() -> the cells under LAND_GRID, or null where no map is baked.
 * Invariants: a map that cannot be had is no error: the height rules then decide, as everywhere without one.
 * How to change safely: bake a place = one more file; nothing here names one. */
import { COVER_GRID, cutCover, decodeCover, LAND_GRID, type CoverFile } from '../world/earth/cover';
import type { Centre } from '../world/earth/groundWindow';
import { geoAt, type GeoPoint } from '../world/earth/place';

const URLS = import.meta.glob<string>('../../assets/cover/*.bin', { query: '?url', import: 'default', eager: true });
const FILES = Object.entries(URLS).map(([path, url]) => {
  const [lat, lon] = path.slice(0, -4).split('_').slice(-2).map(Number);
  return { url, at: { lat: lat!, lon: lon! } };
});
const M_PER_DEG = 111320, HALF_M = (COVER_GRID.n * COVER_GRID.cellM) / 2;
let open: { url: string; file: Promise<CoverFile | null> } | null = null;

async function read(url: string, at: GeoPoint): Promise<CoverFile | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { at, cells: decodeCover(await r.arrayBuffer()) };
  } catch (e) { console.warn(`[ground] no cover map: ${String(e)}`); open = null; return null; }
}

export async function coverFor(anchor: GeoPoint, c: Centre): Promise<Uint8Array | null> {
  const p = geoAt(anchor, c.cx, c.cz);
  const far = (a: GeoPoint): number => M_PER_DEG * Math.max(Math.abs(a.lat - p.lat), Math.abs(a.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180));
  const hit = FILES.map((f) => ({ ...f, d: far(f.at) })).sort((a, b) => a.d - b.d)[0];
  if (!hit || hit.d > HALF_M + (LAND_GRID.n * LAND_GRID.cellM) / 2) return null;
  if (open?.url !== hit.url) open = { url: hit.url, file: read(hit.url, hit.at) };
  const file = await open.file;
  return file && cutCover(file, anchor, LAND_GRID.n, LAND_GRID.cellM, c.cx, c.cz);
}
