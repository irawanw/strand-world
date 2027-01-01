/* bake_cover.mjs - what really covers the land around a place, as one small file.
 * Purpose: where sand, grass, scrub, trees and fields are, from the ESA WorldCover 2021 satellite map (10 m, CC BY 4.0).
 *   The map's server does not let web pages read it, so the game ships the squares it needs.
 * Usage: node tools/bake_cover.mjs <name> <lat> <lon> -> assets/cover/<name>_<lat>_<lon>.bin (the game finds it by that name)
 * Output: run-length pairs (class, length - 1) of an N x N grid, row 0 north, in the frame of world/earth/place.ts.
 * Invariants: N, CELL_M and the class codes are the ones of src/world/earth/cover.ts.
 * How to change safely: change both files, then bake every place again. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { createServer } from 'vite';

const [name, lat, lon] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
if (!name || !Number.isFinite(lat + lon)) throw new Error('usage: bake_cover.mjs <name> <lat> <lon>');
const BASE = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map', UA = { 'user-agent': 'generic-client' };
const range = async (url, from, n) => {
  const r = await fetch(url, { headers: { ...UA, range: `bytes=${from}-${from + n - 1}` } });
  if (r.status === 404) return null;
  if (r.status !== 206) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const pad = (v, n) => String(Math.abs(v)).padStart(n, '0');
const files = new Map(), blocks = new Map();
/** The 20 m overview of a 3 x 3 degree file: its tile offsets and sizes; null = open sea. */
async function file(la, lo) {
  const url = `${BASE}/ESA_WorldCover_10m_2021_v200_${la < 0 ? 'S' : 'N'}${pad(la, 2)}${lo < 0 ? 'W' : 'E'}${pad(lo, 3)}_Map.tif`;
  const h = await range(url, 0, 65536);
  if (!h) return null;
  const at = h.readUInt32LE(4), next = h.readUInt32LE(at + 2 + h.readUInt16LE(at) * 12), tag = {};
  for (let i = 0; i < h.readUInt16LE(next); i++) {
    const o = next + 2 + i * 12;
    tag[h.readUInt16LE(o)] = [h.readUInt16LE(o + 2), h.readUInt32LE(o + 4), o + 8];
  }
  const one = (t) => tag[t][0] === 3 ? h.readUInt16LE(tag[t][2]) : h.readUInt32LE(tag[t][2]);
  const list = (t) => Array.from({ length: tag[t][1] }, (_, i) => h.readUInt32LE(h.readUInt32LE(tag[t][2]) + i * 4));
  return { url, px: one(256), tile: one(322), offsets: list(324), sizes: list(325) };
}
async function read(la, lo) {
  const a = Math.floor(la / 3) * 3, o = Math.floor(lo / 3) * 3, k = `${a},${o}`;
  if (!files.has(k)) files.set(k, file(a, o));
  const f = await files.get(k);
  if (!f) return 80;
  const x = Math.min(f.px - 1, Math.floor((lo - o) / 3 * f.px)), y = Math.min(f.px - 1, Math.floor((a + 3 - la) / 3 * f.px));
  const cols = Math.ceil(f.px / f.tile), t = Math.floor(y / f.tile) * cols + Math.floor(x / f.tile), b = `${k}/${t}`;
  if (!blocks.has(b)) blocks.set(b, f.sizes[t] ? range(f.url, f.offsets[t], f.sizes[t]).then((d) => inflateSync(d)) : Promise.resolve(null));
  return (await blocks.get(b))?.[(y % f.tile) * f.tile + x % f.tile] ?? 80;
}
const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } });
try {
  const [C, P] = await Promise.all(['cover', 'place'].map((m) => server.ssrLoadModule(`/src/world/earth/${m}.ts`)));
  const { n, cellM } = C.COVER_GRID, out = [], count = {};
  let was = -1, run = 0;
  const flush = () => { if (run) out.push(was, run - 1); run = 0; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const g = P.geoAt({ lat, lon }, (i + 0.5 - n / 2) * cellM, (j + 0.5 - n / 2) * cellM), esa = await read(g.lat, g.lon), c = C.coverOf(esa);
    count[esa] = (count[esa] ?? 0) + 1;
    if (c !== was || run === 256) { flush(); was = c; }
    run++;
  }
  flush();
  mkdirSync('assets/cover', { recursive: true });
  const f = `assets/cover/${name}_${lat}_${lon}.bin`;
  writeFileSync(f, Buffer.from(out));
  console.log(`baked ${f}: ${out.length} bytes; share of each class:`, Object.fromEntries(Object.entries(count).map(([k, v]) => [k, +(v / n / n).toFixed(3)])));
} finally { await server.close(); }
