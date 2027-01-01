/* bake_ground.mjs - the start window of a place as one file, so the first visit fetches no tiles.
 * Purpose: the window the ground worker would build (src/world/earth/groundWindow.ts), written ahead of time.
 * Usage: node tools/bake_ground.mjs <lat> <lon> <start x> <start z> <out.bin> (start = where a visit begins, frame metres)
 * Inputs: Mapterhorn tiles, kept in assets/raw/dem/mh/<z>/<x>/<y>.webp. Outputs: packed fine + wide window around the start.
 * Invariants: the game's own functions do the work; streams are left out (the worker adds them, they compress badly).
 * How to change safely: rebake after any change to groundWindow.ts, lowland.ts or config/ground/erosion.ts. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import sharp from 'sharp';
import { createServer } from 'vite';

const [lat, lon, x, z] = process.argv.slice(2, 6).map(Number), output = process.argv[6];
if (!output || ![lat, lon, x, z].every(Number.isFinite)) throw new Error('usage: bake_ground.mjs <lat> <lon> <start x> <start z> <out.bin>');
const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } });
try {
  const [W, P, L] = await Promise.all(['groundWindow', 'place', 'lowland'].map((m) => server.ssrLoadModule(`/src/world/earth/${m}.ts`)));
  const tile = async (z, x, y) => {
    const f = `assets/raw/dem/mh/${z}/${x}/${y}.webp`;
    if (!existsSync(f)) {
      const r = await fetch(`https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`, { headers: { 'user-agent': 'generic-client' } });
      if (r.status === 404 || r.status === 204) return null;
      if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    }
    const d = await sharp(f).ensureAlpha().raw().toBuffer();
    return Float32Array.from({ length: P.TILE_PX ** 2 }, (_, i) => d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768);
  };
  const tiles = (r) => Promise.all(Array.from({ length: r.cols * r.rows }, (_, k) =>
    tile(r.zoom, P.tileColumn(r.x0 + (k % r.cols), r.zoom), r.y0 + Math.floor(k / r.cols))));
  const p = { lat, lon }, o = { cx: 0, cz: 0 }, c = W.centreFor(o, x, z, false), w = W.centreFor(o, x, z, true);
  const fr = P.tilesFor(p, W.fineGrid(c)), wr = P.tilesFor(p, W.wideGrid(w));
  const g = L.lowlandGrid(w.cx, w.cz, (W.WIDE.n * W.WIDE.cellM) / 2), lr = L.lowlandTiles(p, g);
  const [ft, wt, lt] = await Promise.all([tiles(fr), tiles(wr), tiles(lr)]), base = L.lowlandField(p, g, lr, lt);
  const heights = W.FINE.n ** 2 * 2 + 64, fine = new Uint8Array(W.buildFine(p, c, fr, ft, base).fine, 0, heights + 4).slice();
  fine.set(Buffer.from('GUL1'), heights); // cut already; no streams follow
  const out = W.packGround(fine, c, W.buildWide(p, w, wr, wt, base), w);
  writeFileSync(output, Buffer.from(out));
  console.log(`baked ${output}: ${out.byteLength} bytes, window at ${c.cx}, ${c.cz}, tiles ${ft.length} + ${wt.length} + ${lt.length}`);
} finally { await server.close(); }
