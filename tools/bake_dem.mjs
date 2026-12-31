#!/usr/bin/env node
/* bake_dem.mjs - TERRAIN_GUIDE 7 / the DEM: bake a real DEM window into the
 * one float grid STRAND uses for L0+L1 (world/dem/demMap.ts reads the result).
 *
 * What it does, in order:
 *   1. fetch the z12 tiles that cover the window from every candidate source
 *      (AWS Terrain Tiles terrarium PNG 256 px, Mapterhorn terrarium WebP 512 px),
 *      cached under assets/raw/dem/ (gitignored, re-fetchable);
 *   2. decode terrarium -> metres (decoder ported from
 *      github.com/whidrubeld/three-map-terrain @5a1c57741d9b, MIT:
 *      h = R*256 + G + B/256 - 32768);
 *   3. resample the mosaic onto n x n texels of the LOCAL frame (metres, +X east,
 *      +Z south) with a Catmull-Rom bicubic kernel - the same kernel the runtime
 *      sampler uses, so the bake and the game agree;
 *   4. MEASURE both sources (a straight data seam = an outlier row/column of the
 *      gradient, plus roughness, coverage, range) and pick the cleaner one;
 *   5. repair the chosen grid: level each flagged seam line by half the median
 *      offset of that column/row pair (a merge seam is a constant vertical offset,
 *      so levelling keeps the detail instead of smearing it), fill holes, then
 *      clamp the sea floor to the coast (every sub-sea texel -> sea level, which
 *      is what removes the blocky offshore squares);
 *   6. write assets/dem/<window>.bin (+ .json sidecar: source, attribution, sha256,
 *      every metric) and copy the .bin to public/dem/ so it ships.
 *
 * Usage:
 *   node tools/bake_dem.mjs                      # isafjordur, automatic source pick
 *   node tools/bake_dem.mjs --window=vik --force
 *   node tools/bake_dem.mjs --source=aws         # ignore the metric pick
 *
 * Invariants: the output is deterministic for a given tile cache (no Math.random,
 * no clock in the payload); heights are Int16 DECIMETRES (|h| < 3276.8 m), because
 * the survey carries sub-metre data and storing whole metres put a straight 1 m
 * riser on every gentle slope, which the splat mask then painted as a line; the
 * payload is row-major from the NORTH-West texel, so the runtime mapping stays one
 * multiply.
 * How to change safely: the binary layout lives in ONE place here (writeDem) and is
 * mirrored by the parser header in src/world/dem/demMap.ts - change both, bump the
 * header version, and bump WORLD_VERSION (the landforms move).
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  SOURCES,
  ZOOM,
  mercator,
  unmercator,
  buildMosaic,
  resample,
  measure,
  levelSeams,
  fillHoles,
} from './lib/demBake.mjs';
import { writeDem, MM_PER_UNIT } from './lib/demWrite.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'assets/dem');
const SHIP = path.join(ROOT, 'public/dem');

/** Candidate windows (TERRAIN_GUIDE 7). The square's true-GROUND extent is
 * --span metres; the Web-Mercator extent is span / cos(lat) (conformal scale). */
const WINDOWS = {
  isafjordur: {
    lon: -23.08,
    lat: 66.05,
    note: 'Isafjordurdjup: basalt plateaus 600-900 m, steep fjord walls, open sea, a lake',
  },
  seydisfjordur: {
    lon: -13.96,
    lat: 65.262,
    note: 'Seydisfjordur: dramatic, up to 1811 m',
  },
  landmannalaugar: {
    lon: -19.06,
    lat: 64.06,
    note: 'Landmannalaugar: highland rhyolite',
  },
  leven: {
    lon: -5.192884,
    lat: 56.666173,
    // the centre puts the Onich bay meadow on the game spawn (-1815,-4043)
    note: 'Loch Leven, Scotland: sea loch, islets, native oakwood shores, peaks to 1014 m',
  },
  vik: { lon: -19.0, lat: 63.4, note: 'Vik: south coast, cliffs, glacier inland' },
};


const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};

/* --------------------------------------------------------------------- main */
const winName = arg('window', 'isafjordur');
const win = WINDOWS[winName];
if (!win) {
  console.error(`unknown window ${winName}; known: ${Object.keys(WINDOWS).join(', ')}`);
  process.exit(2);
}
const n = Number(arg('n', '1024'));
const spanM = Number(arg('span', '16000'));
const force = process.argv.includes('--force');
const wantSource = arg('source', 'auto');

const [e0, n0] = mercator(win.lon, win.lat);
const k = 1 / Math.cos((win.lat * Math.PI) / 180);
const half = spanM / 2;
const corners = [];
for (const [sx, sz] of [
  [-half, -half],
  [half, -half],
  [-half, half],
  [half, half],
]) {
  const [lon, lat] = unmercator(e0 + sx * k, n0 - sz * k);
  const s = 2 ** ZOOM;
  corners.push([
    ((lon + 180) / 360) * s,
    ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * s,
  ]);
}
const tx0 = Math.floor(Math.min(...corners.map((p) => p[0])));
const tx1 = Math.floor(Math.max(...corners.map((p) => p[0])));
const ty0 = Math.floor(Math.min(...corners.map((p) => p[1])));
const ty1 = Math.floor(Math.max(...corners.map((p) => p[1])));
console.log(
  `window ${winName} lon ${win.lon} lat ${win.lat} span ${spanM} m -> z${ZOOM} tiles x ${tx0}..${tx1}, y ${ty0}..${ty1} (${(tx1 - tx0 + 1) * (ty1 - ty0 + 1)} per source)`,
);

const candidates = wantSource === 'auto' ? Object.keys(SOURCES) : [wantSource];
const results = [];
for (const name of candidates) {
  const mosaic = await buildMosaic(name, tx0, tx1, ty0, ty1, force);
  const g = resample(mosaic, win, n, spanM, tx0, ty0);
  const m = measure(g, n);
  const blank = mosaic.tiles.filter((t) => t.status === 'blank').length;
  const missing = mosaic.tiles.filter((t) => typeof t.status === 'number').length;
  console.log(
    `${name}: tiles ${mosaic.tiles.length} (blank ${blank}, http-missing ${missing}) px/tile ${mosaic.tilePx} | ` +
      `h ${m.minM}..${m.maxM} m below0 ${m.below0Pct}% holes ${m.holesPct}% rough ${m.roughM} m | ` +
      `seams cols ${m.seamCols} rows ${m.seamRows} worst ${m.worstSeamX}x score ${m.score}`,
  );
  results.push({ name, g, m, mosaic, blank, missing });
}

let pick;
if (results.length === 1) {
  pick = results[0];
} else {
  const usable = results.filter((r) => r.m.holesPct < 25);
  if (!usable.length) {
    console.error('no source covers the window');
    process.exit(1);
  }
  usable.sort((a, b) => a.m.score - b.m.score || b.mosaic.tilePx - a.mosaic.tilePx);
  pick = usable[0];
  console.log(
    `picked ${pick.name} (seam score ${pick.m.score}, ${pick.mosaic.tilePx} px/tile)`,
  );
}

const before = pick.m.score;
const fixedCols = levelSeams(pick.g, n, pick.m.seams.cols, 'col');
const fixedRows = levelSeams(pick.g, n, pick.m.seams.rows, 'row');
const holesLeft = fillHoles(pick.g, n);
let seaClamped = 0;
for (let i = 0; i < n * n; i++) {
  if (Number.isFinite(pick.g[i]) && pick.g[i] < 0) {
    pick.g[i] = 0;
    seaClamped++;
  }
}
const after = measure(pick.g, n).score;
console.log(
  `repaired ${pick.name}: levelled ${fixedCols} column line(s) + ${fixedRows} row line(s), ` +
    `holes left ${holesLeft}, sea-clamped ${((100 * seaClamped) / (n * n)).toFixed(1)}% of texels; ` +
    `seam score ${before} -> ${after}`,
);
if (holesLeft) {
  console.error('the window still has holes; not shipping a broken DEM');
  process.exit(1);
}

const flags = 1 | (fixedCols ? 2 : 0) | (fixedRows ? 4 : 0);
const bin = writeDem(pick.g, n, spanM, win, SOURCES[pick.name].id, flags, before, after);
const sha = createHash('sha256').update(bin).digest('hex');
await mkdir(OUT, { recursive: true });
await mkdir(SHIP, { recursive: true });
await writeFile(path.join(OUT, `${winName}.bin`), bin);
await writeFile(path.join(SHIP, `${winName}.bin`), bin);
const side = {
  window: winName,
  note: win.note,
  centreLon: win.lon,
  centreLat: win.lat,
  spanM,
  n,
  cellM: spanM / n,
  format: { version: 2, unit: 'decimetres', mmPerUnit: MM_PER_UNIT, storedQuantumM: 0.1 },
  source: pick.name,
  sourceAttribution: SOURCES[pick.name].attribution,
  decoder:
    'whidrubeld/three-map-terrain @5a1c57741d9b (MIT): h = R*256 + G + B/256 - 32768',
  zoom: ZOOM,
  tiles: pick.mosaic.tiles,
  metrics: {
    before,
    after,
    ...pick.m,
    seaClampedPct: +((100 * seaClamped) / (n * n)).toFixed(2),
    fixedCols,
    fixedRows,
  },
  alternatives: results
    .filter((r) => r !== pick)
    .map((r) => ({
      source: r.name,
      score: r.m.score,
      holesPct: r.m.holesPct,
      roughM: r.m.roughM,
      seamCols: r.m.seamCols,
      seamRows: r.m.seamRows,
    })),
  sha256: sha,
  bytes: bin.length,
};
await writeFile(path.join(OUT, `${winName}.json`), JSON.stringify(side, null, 2) + '\n');
console.log(
  `wrote assets/dem/${winName}.bin (${(bin.length / 1e6).toFixed(2)} MB, sha256 ${sha.slice(0, 16)}...) and public/dem/${winName}.bin`,
);
