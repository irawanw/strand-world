/* demBake.mjs — projection, tile fetching, resampling, seam repair and the DEM
 * binary writer for tools/bake_dem.mjs.
 * Purpose: keep the bake script about choosing a window and reporting; this module
 * holds the geometry/IO half.
 * Inputs: a source key, tile range, window spec and an n x n height grid.
 * Outputs: a NaN-filled mosaic, a resampled grid, seam/hole metrics, and the SDEM
 * Buffer; `writeDem` documents the 64 B header layout.
 * Invariants: terrarium decoding is the pinned source's (h = R*256 + G + B/256 -
 * 32768 m); resampling uses the same Keys cubic (a = -0.5) as the runtime; the
 * writer quantises to decimetres (version 2) so sub-metre slopes survive.
 * How to change safely: a new source is a SOURCES entry, not a branch in the
 * decoder; a new header field needs a version bump and a matching reader.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const RAW = path.resolve(import.meta.dirname, '..', '..', 'assets/raw/dem');

/** Tile sources. `blankIsNoData`: a tile that decodes to ONE colour carries no
 * data (Mapterhorn answers a flat 0 m WebP outside its coverage), which is the
 * only reliable way to tell "no data" from "sea". */
export const SOURCES = {
  aws: {
    url: (z, x, y) =>
      `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
    ext: 'png',
    tilePx: 256,
    id: 1,
    attribution:
      'Terrain Tiles: Mapzen / AWS Open Data (ArcticDEM, SRTM, REMA, NOAA), terrarium encoding, https://aws.amazon.com/marketplace/pp/prodview-t22mebxzwjhu6 (data PDDL / CC-BY)',
  },
  mh: {
    url: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`,
    ext: 'webp',
    tilePx: 512,
    id: 2,
    blankIsNoData: true,
    attribution:
      'Mapterhorn terrain tiles (terrarium encoding), https://tiles.mapterhorn.com',
  },
};

export const ZOOM = 12;
const R = 6378137; // WGS84 semi-major axis, m (EPSG:3857)

/* ---------------------------------------------------------------- projection */
/** lon/lat (deg) -> EPSG:3857 metres. */
export function mercator(lonDeg, latDeg) {
  const lam = (lonDeg * Math.PI) / 180;
  const phi = (latDeg * Math.PI) / 180;
  return [R * lam, R * Math.log(Math.tan(Math.PI / 4 + phi / 2))];
}
/** EPSG:3857 metres -> lon/lat (deg). */
export function unmercator(e, n) {
  return [
    (e / R) * (180 / Math.PI),
    (2 * Math.atan(Math.exp(n / R)) - Math.PI / 2) * (180 / Math.PI),
  ];
}
/** EPSG:3857 metres -> continuous pixel coords in the z/x/y tile grid of a source
 * whose tiles are `tilePx` px wide (the same maths as ElevationSource.class.ts). */
function toPixel(e, n, z, tilePx) {
  const [lon, lat] = unmercator(e, n);
  const phi = (lat * Math.PI) / 180;
  const s = 2 ** z * tilePx;
  const gx = ((lon + 180) / 360) * s;
  const gy = ((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * s;
  return [gx, gy];
}
/* ------------------------------------------------------------ tile fetching */
async function tileBuffer(srcKey, x, y, force) {
  const src = SOURCES[srcKey];
  const file = path.join(RAW, srcKey, String(ZOOM), String(x), `${y}.${src.ext}`);
  if (!force && existsSync(file)) return { buf: await readFile(file), status: 'cache' };
  const res = await fetch(src.url(ZOOM, x, y), {
    headers: { 'user-agent': 'dem-bake' },
  });
  if (!res.ok) return { buf: null, status: res.status };
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buf);
  return { buf, status: 'fetched' };
}

/** terrarium RGBA -> metres (the decoder of the pinned source above). */
async function decodeHeights(buf, tilePx) {
  const raw = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { data, info } = raw;
  if (info.width !== tilePx || info.height !== tilePx) return null;
  const h = new Float32Array(tilePx * tilePx);
  let uniq = 1;
  let last = -1;
  for (let p = 0, i = 0; p < data.length; p += 4, i++) {
    const key = data[p] * 65536 + data[p + 1] * 256 + data[p + 2];
    if (last !== -1 && key !== last) uniq++;
    last = key;
    h[i] = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768;
  }
  return { h, uniq };
}

/** Fetch + place every tile of the window into one NaN-filled mosaic. */
export async function buildMosaic(srcKey, x0, x1, y0, y1, force) {
  const src = SOURCES[srcKey];
  const cols = x1 - x0 + 1;
  const rows = y1 - y0 + 1;
  const W = cols * src.tilePx;
  const H = rows * src.tilePx;
  const grid = new Float32Array(W * H).fill(NaN);
  const tiles = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const got = await tileBuffer(srcKey, tx, ty, force);
      const rec = { z: ZOOM, x: tx, y: ty, status: got.status };
      if (got.buf) {
        const dec = await decodeHeights(got.buf, src.tilePx);
        if (!dec) {
          rec.status = 'wrong-size';
        } else if (src.blankIsNoData && dec.uniq === 1) {
          rec.status = 'blank';
        } else {
          let mn = Infinity;
          let mx = -Infinity;
          for (let i = 0; i < dec.h.length; i++) {
            const v = dec.h[i];
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
          rec.uniq = dec.uniq;
          rec.minM = +mn.toFixed(1);
          rec.maxM = +mx.toFixed(1);
          for (let py = 0; py < src.tilePx; py++) {
            const row = ((ty - y0) * src.tilePx + py) * W + (tx - x0) * src.tilePx;
            grid.set(dec.h.subarray(py * src.tilePx, (py + 1) * src.tilePx), row);
          }
        }
      }
      tiles.push(rec);
    }
  }
  return { grid, W, H, tilePx: src.tilePx, tiles };
}

/* --------------------------------------------------------------- resampling */
/** Catmull-Rom 1D weights (Keys cubic, a = -0.5): the kernel the runtime uses. */
function catmull(t) {
  const a = Math.abs(t);
  if (a < 1) return 1.5 * a * a * a - 2.5 * a * a + 1;
  return -0.5 * a * a * a + 2.5 * a * a - 4 * a + 2;
}

/** Bicubic sample of a NaN-filled grid. NaN neighbours are skipped and the
 * remaining weights renormalised, so a hole at the mosaic edge does not punch a
 * hole in the window. */
function bicubic(grid, W, H, fx, fy) {
  const bx = Math.floor(fx) - 1;
  const by = Math.floor(fy) - 1;
  let sum = 0;
  let wsum = 0;
  for (let dy = 0; dy < 4; dy++) {
    const iy = by + dy;
    if (iy < 0 || iy >= H) continue;
    const wy = catmull(fy - (by + dy));
    for (let dx = 0; dx < 4; dx++) {
      const ix = bx + dx;
      if (ix < 0 || ix >= W) continue;
      const v = grid[iy * W + ix];
      if (!Number.isFinite(v)) continue;
      const w = wy * catmull(fx - (bx + dx));
      sum += w * v;
      wsum += w;
    }
  }
  return wsum > 0 ? sum / wsum : NaN;
}

/** Resample a source mosaic onto the window's n x n local grid (+X east, +Z south,
 * texel centres at -half + (i+0.5)*cell). `ox`/`oy` are the mosaic's first tile
 * coordinates: toPixel returns GLOBAL z-tile pixels, the mosaic is local. */
export function resample(mosaic, win, n, spanM, ox, oy) {
  const [e0, n0] = mercator(win.lon, win.lat);
  const k = 1 / Math.cos((win.lat * Math.PI) / 180); // ground m -> Mercator m
  const cell = spanM / n;
  const half = spanM / 2;
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const zM = -half + (j + 0.5) * cell;
    for (let i = 0; i < n; i++) {
      const xM = -half + (i + 0.5) * cell;
      const [gx, gy] = toPixel(e0 + xM * k, n0 - zM * k, ZOOM, mosaic.tilePx);
      out[j * n + i] = bicubic(
        mosaic.grid,
        mosaic.W,
        mosaic.H,
        gx - ox * mosaic.tilePx,
        gy - oy * mosaic.tilePx,
      );
    }
  }
  return out;
}

/* ------------------------------------------------------------------ metrics */
/** Mean |dh| across every column pair i|i+1 (valid pairs only). */
function colSteps(g, n) {
  const out = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    let s = 0;
    let c = 0;
    for (let j = 0; j < n; j++) {
      const a = g[j * n + i];
      const b = g[j * n + i + 1];
      if (Number.isFinite(a) && Number.isFinite(b)) {
        s += Math.abs(b - a);
        c++;
      }
    }
    out[i] = c ? s / c : 0;
  }
  return out;
}
/** Mean |dh| across every row pair j|j+1. */
function rowSteps(g, n) {
  const out = new Float64Array(n - 1);
  for (let j = 0; j < n - 1; j++) {
    let s = 0;
    let c = 0;
    for (let i = 0; i < n; i++) {
      const a = g[j * n + i];
      const b = g[(j + 1) * n + i];
      if (Number.isFinite(a) && Number.isFinite(b)) {
        s += Math.abs(b - a);
        c++;
      }
    }
    out[j] = c ? s / c : 0;
  }
  return out;
}
const median = (a) => {
  const s = Array.from(a)
    .filter((v) => Number.isFinite(v))
    .sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
/** A straight data seam is a column/row whose step mean is several times the
 * median AND a real jump - rough terrain is not a seam. */
function findSeams(steps) {
  const m = median(steps);
  const hit = [];
  for (let i = 0; i < steps.length; i++) {
    const ratio = m > 0 ? steps[i] / m : 0;
    if (ratio > 4 && steps[i] > 1.5) {
      hit.push({ i: i + 1, ratio: +ratio.toFixed(2), stepM: +steps[i].toFixed(2) });
    }
  }
  return { median: m, hit };
}

export function measure(g, n) {
  let holes = 0;
  let below = 0;
  let mn = Infinity;
  let mx = -Infinity;
  let rough = 0;
  let roughN = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = g[j * n + i];
      if (!Number.isFinite(v)) {
        holes++;
        continue;
      }
      if (v < 0) below++;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  }
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = g[j * n + i];
      const b = g[j * n + i + 1];
      const c = g[(j + 1) * n + i];
      if (Number.isFinite(a) && Number.isFinite(b)) {
        rough += Math.abs(b - a);
        roughN++;
      }
      if (Number.isFinite(a) && Number.isFinite(c)) {
        rough += Math.abs(c - a);
        roughN++;
      }
    }
  }
  const sc = findSeams(colSteps(g, n));
  const sr = findSeams(rowSteps(g, n));
  const ratioSum =
    sc.hit.reduce((a, b) => a + b.ratio, 0) + sr.hit.reduce((a, b) => a + b.ratio, 0);
  return {
    holesPct: +((100 * holes) / (n * n)).toFixed(2),
    below0Pct: +((100 * below) / (n * n)).toFixed(2),
    minM: +mn.toFixed(1),
    maxM: +mx.toFixed(1),
    roughM: +(rough / Math.max(1, roughN)).toFixed(3),
    seamCols: sc.hit.length,
    seamRows: sr.hit.length,
    worstSeamX: +Math.max(
      0,
      ...sc.hit.map((h) => h.ratio),
      ...sr.hit.map((h) => h.ratio),
    ).toFixed(2),
    score: +(sc.hit.length + sr.hit.length + 0.25 * ratioSum).toFixed(2),
    seams: {
      colMedianM: +sc.median.toFixed(3),
      rowMedianM: +sr.median.toFixed(3),
      cols: sc.hit.slice(0, 24),
      rows: sr.hit.slice(0, 24),
    },
  };
}

/* ------------------------------------------------------------------ repairs */
/** Level a flagged straight seam: a dataset merge line is a constant vertical
 * offset, so shift the two sides toward each other by half the median offset.
 * Blurring would throw away the real relief on both sides. */
export function levelSeams(g, n, lines, axis) {
  let done = 0;
  for (const L of lines) {
    const diffs = [];
    for (let k = 0; k < n; k++) {
      const a = axis === 'col' ? g[k * n + L.i - 1] : g[(L.i - 1) * n + k];
      const b = axis === 'col' ? g[k * n + L.i] : g[L.i * n + k];
      if (Number.isFinite(a) && Number.isFinite(b)) diffs.push(b - a);
    }
    if (!diffs.length) continue;
    const off = median(diffs) / 2;
    if (Math.abs(off) < 0.2) continue;
    for (let k = 0; k < n; k++) {
      const ia = axis === 'col' ? k * n + L.i - 1 : (L.i - 1) * n + k;
      const ib = axis === 'col' ? k * n + L.i : L.i * n + k;
      if (Number.isFinite(g[ia])) g[ia] += off;
      if (Number.isFinite(g[ib])) g[ib] -= off;
    }
    done++;
  }
  return done;
}

/** Close holes by averaging the valid 4-neighbours, sweeping until nothing is
 * left to fill (a hole is a missing tile edge: always a thin band). */
export function fillHoles(g, n) {
  let left = 0;
  for (let pass = 0; pass < 64; pass++) {
    let filled = 0;
    left = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const idx = j * n + i;
        if (Number.isFinite(g[idx])) continue;
        left++;
        let s = 0;
        let c = 0;
        if (i > 0 && Number.isFinite(g[idx - 1])) {
          s += g[idx - 1];
          c++;
        }
        if (i < n - 1 && Number.isFinite(g[idx + 1])) {
          s += g[idx + 1];
          c++;
        }
        if (j > 0 && Number.isFinite(g[idx - n])) {
          s += g[idx - n];
          c++;
        }
        if (j < n - 1 && Number.isFinite(g[idx + n])) {
          s += g[idx + n];
          c++;
        }
        if (c) {
          g[idx] = s / c;
          filled++;
        }
      }
    }
    if (!left || !filled) break;
  }
  return left;
}

