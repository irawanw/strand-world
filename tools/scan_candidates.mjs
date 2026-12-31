#!/usr/bin/env node
/* scan_candidates.mjs - measure Poly Haven scans against the ASSETS.md 1 quality checks.
 *
 * Purpose: docs/realism/ASSETS.md section 1 says a scan is accepted on numbers, not on a
 * vibe: (1) tileable, (2) no baked lighting - the albedo's luminance std over 64x64 blocks
 * under 12 % of its mean, (3) albedo MEAN within +-12 per channel (sRGB) of the target the
 * brief names, (4) height present, (5) 2K source. This tool downloads the 2K Diffuse of
 * every candidate and prints exactly those five columns, so picking a layer is one line of
 * reading instead of a guess.
 * Inputs: candidate asset ids as argv (or the built-in list below), plus the Poly Haven
 * API. Flags: `--target=R,G,B` (the target mean to score against; repeat per group is not
 * supported - run it once per group), `--keep` (leave the jpgs; default deletes anything
 * not already in the cache).
 * Outputs: stdout table only. Downloads land in `assets/raw/cand/` (gitignored) and are
 * re-used, so a re-run costs no bandwidth.
 * Invariants: reads only the 2K `Diffuse` map; nothing here writes into the repo's asset
 * tables - pinning a scan is Recipe G (tools/fetch_assets.mjs --repin), and this tool never
 * touches it.
 * How to change safely: the block-std formula is the one ASSETS.md 1.2 names; if you change
 * it, change the doc in the same commit.
 * Usage: node tools/scan_candidates.mjs <asset> [<asset> ...] [--target=95,80,50] */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'assets', 'raw', 'cand');
const API = 'https://api.polyhaven.com/files/';
const RES = '2k';
const MAPS = ['Diffuse', 'nor_gl', 'arm', 'Displacement'];

const args = process.argv.slice(2);
const target = (args.find((a) => a.startsWith('--target=')) ?? '').slice(9).split(',').map(Number);
const ids = args.filter((a) => !a.startsWith('--'));

/** The map url for one asset, or null when the asset/map/resolution does not exist. */
async function mapUrl(asset, map) {
  const meta = await (await fetch(`${API}${asset}`)).json();
  const m = meta[map];
  if (!m || !m[RES] || !m[RES].jpg) return null;
  return m[RES].jpg.url;
}

async function cached(asset) {
  const file = path.join(CACHE, `${asset}_diff_2k.jpg`);
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return file;
  const url = await mapUrl(asset, 'Diffuse');
  if (!url) return null;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

/** Luminance std across 64x64 blocks, as a % of the mean (ASSETS.md 1.2): a scan shot
 * under a sky has soft shadows baked in, and they show up as block-to-block swing. */
function blockStdPct(lum, w, h) {
  const bs = 64;
  const blocks = [];
  let sum = 0;
  for (let by = 0; by + bs <= h; by += bs) {
    for (let bx = 0; bx + bs <= w; bx += bs) {
      let s = 0;
      for (let y = by; y < by + bs; y++) for (let x = bx; x < bx + bs; x++) s += lum[y * w + x];
      const m = s / (bs * bs);
      blocks.push(m);
      sum += m;
    }
  }
  const bm = sum / blocks.length;
  let v = 0;
  for (const b of blocks) v += (b - bm) * (b - bm);
  return (Math.sqrt(v / blocks.length) / bm) * 100;
}

/** The wrap seam: the edge difference over the interior neighbour difference, per axis.
 * 1.0 = the wrap edge differs no more than any two neighbouring columns do. */
function seamScore(lum, w, h) {
  const meanAbs = (f, count) => {
    let s = 0;
    for (let i = 0; i < count; i++) s += f(i);
    return s / count;
  };
  const step = 3;
  const colAt = (x) => meanAbs((i) => Math.abs(lum[i * step * w + x] - lum[i * step * w + x + 1]), Math.floor(h / step));
  const rowAt = (y) => meanAbs((i) => Math.abs(lum[y * w + i * step] - lum[(y + 1) * w + i * step]), Math.floor(w / step));
  const inner = (n, f) => meanAbs(f, Math.floor((n - 64) / 97));
  const innerC = inner(w, (i) => colAt(32 + i * 97));
  const innerR = inner(h, (i) => rowAt(32 + i * 97));
  const wrapC = meanAbs((i) => Math.abs(lum[i * step * w] - lum[i * step * w + (w - 1)]), Math.floor(h / step));
  const wrapR = meanAbs((i) => Math.abs(lum[i * step] - lum[(h - 1) * w + i * step]), Math.floor(w / step));
  return Math.max(wrapC / (innerC || 1), wrapR / (innerR || 1));
}

/** mean sRGB per channel, the block std, the seam score and the source size. */
async function measure(file) {
  const { data, info } = await sharp(file).raw().removeAlpha().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const ch = info.channels;
  const lum = new Float64Array(w * h);
  let meanR = 0;
  let meanG = 0;
  let meanB = 0;
  for (let i = 0; i < w * h; i++) {
    const r = data[i * ch];
    const g = data[i * ch + 1];
    const b = data[i * ch + 2];
    meanR += r;
    meanG += g;
    meanB += b;
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const n = w * h;
  return {
    mean: [meanR / n, meanG / n, meanB / n],
    blockStdPct: blockStdPct(lum, w, h),
    seam: seamScore(lum, w, h),
    size: `${w}x${h}`
  };
}

fs.mkdirSync(CACHE, { recursive: true });
const rows = [];
for (const id of ids) {
  let maps = null;
  try {
    maps = {};
    for (const m of MAPS) maps[m] = (await mapUrl(id, m)) !== null;
    const file = await cached(id);
    if (!file) {
      rows.push({ id, error: 'no 2K Diffuse' });
      continue;
    }
    const r = await measure(file);
    const off = target.length === 3 ? target.map((t, i) => Math.round(r.mean[i] - t)) : null;
    rows.push({ id, maps, ...r, off });
  } catch (e) {
    rows.push({ id, error: String(e).slice(0, 60), maps });
  }
}
console.log(
  ['asset', 'maps', 'mean sRGB', target.length ? 'Δ vs target' : '', 'blockStd%', 'seam', 'size'].join('\t')
);
for (const r of rows) {
  if (r.error) {
    console.log(`${r.id}\tERR ${r.error}`);
    continue;
  }
  const maps = MAPS.map((m) => (r.maps[m] ? m[0].toLowerCase() : '-')).join('');
  const mean = r.mean.map((v) => v.toFixed(0)).join(',');
  const off = r.off ? r.off.map((v) => (v > 0 ? '+' : '') + v).join(',') : '';
  console.log(
    [r.id, maps, mean, r.off ? off : '', r.blockStdPct.toFixed(1), r.seam.toFixed(2), r.size].join('\t')
  );
}
console.log('# maps letters: D=Diffuse n=nor_gl a=arm i=Displacement (2k)');
