/* groundTiles.ts - elevation tiles over the network, as metres.
 * Purpose: the browser half of world/earth/place.ts, for the ground worker.
 * Inputs: a TileRange. Outputs: fetchTiles -> Tiles (null = open sea or no data).
 * Invariants: a tile the server does not have is open sea; any other failure throws (no ground is better
 *   reported than invented). Pixels are read without colour conversion: they are numbers, not a picture.
 * How to change safely: source and licence are in assets/LICENSES.md (Mapterhorn). */
import { TILE_PX, tileColumn, type TileRange, type Tiles } from '../world/earth/place';

const TILES = 'https://tiles.mapterhorn.com';
/** Decoded tiles kept (1 MB each): neighbouring windows share most of theirs. */
const KEEP = 40;
const cache = new Map<string, Float32Array | null>();

async function tileMetres(zoom: number, x: number, y: number): Promise<Float32Array | null> {
  if (y < 0 || y >= 2 ** zoom) return null;
  const key = `${zoom}/${tileColumn(x, zoom)}/${y}`, had = cache.get(key);
  if (had !== undefined) { cache.delete(key); cache.set(key, had); return had; }
  const r = await fetch(`${TILES}/${key}.webp`, { referrerPolicy: 'no-referrer' });
  let h: Float32Array | null = null;
  if (r.status !== 404 && r.status !== 204) {
    if (!r.ok) throw new Error(`elevation tile ${key}: HTTP ${r.status}`);
    const img = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (img.width !== TILE_PX) throw new Error(`elevation tile ${key}: ${img.width} px`);
    const ctx = new OffscreenCanvas(TILE_PX, TILE_PX).getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    img.close();
    const d = ctx.getImageData(0, 0, TILE_PX, TILE_PX).data;
    h = new Float32Array(TILE_PX * TILE_PX);
    for (let i = 0; i < h.length; i++) h[i] = d[i * 4]! * 256 + d[i * 4 + 1]! + d[i * 4 + 2]! / 256 - 32768;
  }
  cache.set(key, h);
  for (const old of cache.keys()) { if (cache.size <= KEEP) break; cache.delete(old); }
  return h;
}

export const fetchTiles = (r: TileRange): Promise<Tiles> => Promise.all(Array.from({ length: r.cols * r.rows }, (_, k) =>
  tileMetres(r.zoom, r.x0 + (k % r.cols), r.y0 + Math.floor(k / r.cols))));
