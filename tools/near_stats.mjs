/* near_stats.mjs (docs/G4_NEAR_GROUND.md) - the four metrics the
 * gates are written against, measured on a THIRD of a frame (--band bottom =
 * rows >= 2H/3, the 0-5 m ground band; --band middle = H/3..2H/3, the mid
 * tiers; default bottom, the original gate definition):
 *
 *   FOL   share of pixels with G > 1.1 R            (green foliage cover)
 *   GR    mean G / mean R over the band             (how green, not just how much)
 *   LUMA  mean luma 0.2126R+0.7152G+0.0722B, sRGB   (the near band must be DARK: 45-65)
 *   BARE  share of 32x32 tiles whose median pixel is ground-coloured: not
 *         foliage (G <= 1.1 R) and not dark (luma >= DARK_LUMA) - a bare patch
 *
 * Inputs: PNG or JPEG paths (sharp decodes both to raw sRGB 8-bit).
 * Output: one line per image, `name FOL GR LUMA BARE`, to stdout.
 *
 * Reference medians (19 Fab meadow images, PLAN 11-03): FOL 0.89 (0.68-0.93),
 * GR 1.29 (1.17-1.88), LUMA 45-65. Gate on reference 01: FOL 0.89 +-0.01,
 * GR 1.26 +-0.01.
 *
 * How to change safely: the GATE numbers were produced with THIS definition
 * (strict >, bottom third = rows >= 2H/3, medians per fully-inside 32x32
 * tile). Any change here moves every gate - re-measure all 19 refs before
 * quoting old numbers. `node tools/near_stats.mjs --selftest` checks the
 * math on two synthetic images; vitest runs the same via
 * tools/near_stats.test.mjs. */
import { resolve } from 'node:path';
import sharp from 'sharp';
import { PNG } from 'pngjs';

/** A pixel this dark is shadow/sward interior, not bare ground. */
export const DARK_LUMA = 35;
/** Foliage test: G > 1.1 R (the PLAN's definition, strict). */
export const FOLIAGE_GR = 1.1;
/** The bare-tile edge, pixels. */
export const TILE_PX = 32;

/**
 * Core stats on a raw RGB (3 byte/px, row-major) buffer.
 * @returns {{FOL:number, GR:number, LUMA:number, BARE:number, n:number, tiles:number}}
 */
export function nearStats(rgb, width, height, band = 'bottom') {
  /* -fix: `band` selects the frame third the metrics run on.
   * 'bottom' (rows >= 2H/3) is the ORIGINAL definition every existing gate was
   * measured with - keep it as the default so old numbers stay comparable.
   * 'middle' (H/3 <= rows < 2H/3) is the mid-tier meadow: the hill_near hue
   * continuity gate compares middle GR to bottom GR (within 15 %). */
  const y0 = band === 'middle' ? Math.floor(height / 3) : Math.floor((height * 2) / 3);
  const y1 = band === 'middle' ? Math.floor((height * 2) / 3) : height;
  let n = 0;
  let fol = 0;
  let sumR = 0;
  let sumG = 0;
  let sumLuma = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * width * 3;
    for (let x = 0; x < width; x++) {
      const p = row + x * 3;
      const r = rgb[p];
      const g = rgb[p + 1];
      const b = rgb[p + 2];
      n++;
      if (g > FOLIAGE_GR * r) fol++;
      sumR += r;
      sumG += g;
      sumLuma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
  }
  // BARE: per-tile median colour; ground-coloured = not foliage, not dark.
  let tiles = 0;
  let bare = 0;
  const med = new Uint8Array(3);
  for (let ty = y0; ty + TILE_PX <= y1; ty += TILE_PX) {
    for (let tx = 0; tx + TILE_PX <= width; tx += TILE_PX) {
      const vals = [
        new Uint8Array(TILE_PX * TILE_PX),
        new Uint8Array(TILE_PX * TILE_PX),
        new Uint8Array(TILE_PX * TILE_PX)
      ];
      let k = 0;
      for (let y = ty; y < ty + TILE_PX; y++) {
        const row = y * width * 3;
        for (let x = tx; x < tx + TILE_PX; x++) {
          const p = row + x * 3;
          vals[0][k] = rgb[p];
          vals[1][k] = rgb[p + 1];
          vals[2][k] = rgb[p + 2];
          k++;
        }
      }
      for (let c = 0; c < 3; c++) {
        vals[c].sort(cmp);
        med[c] = vals[c][k >> 1];
      }
      const luma = 0.2126 * med[0] + 0.7152 * med[1] + 0.0722 * med[2];
      const foliage = med[1] > FOLIAGE_GR * med[0];
      tiles++;
      if (!foliage && luma >= DARK_LUMA) bare++;
    }
  }
  return {
    FOL: n ? fol / n : 0,
    GR: sumR ? sumG / sumR : 0,
    LUMA: n ? sumLuma / n : 0,
    BARE: tiles ? bare / tiles : 0,
    n,
    tiles
  };
}

function cmp(a, b) {
  return a - b;
}

/** Decode any PNG/JPEG to {rgb, width, height} raw sRGB. */
export async function loadRgb(path) {
  const img = sharp(path).removeAlpha().raw();
  const { data, info } = await img.toBuffer({ resolveWithObject: true });
  return { rgb: data, width: info.width, height: info.height };
}

/** Two synthetic frames for the selftest: a full green sward band under a
 * bright sky, and a bare dirt band under the same sky. */
export function syntheticFrames() {
  const W = 128;
  const H = 96; // band = rows 64..95
  const mk = (ground) => {
    const rgb = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++) {
      const y = (i / W) | 0;
      const [r, g, b] = y < 64 ? [200, 210, 230] : ground;
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = b;
    }
    return { rgb, width: W, height: H };
  };
  // (40,80,20): foliage; (90,80,60): bare ground, not dark.
  return [
    { name: 'green', ...mk([40, 80, 20]) },
    { name: 'bare', ...mk([90, 80, 60]) }
  ];
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--selftest') {
    const [green, bare] = syntheticFrames().map((f) => nearStats(f.rgb, f.width, f.height));
    const ok =
      green.FOL === 1 &&
      Math.abs(green.GR - 2) < 1e-9 &&
      green.BARE === 0 &&
      Math.abs(green.LUMA - (0.2126 * 40 + 0.7152 * 80 + 0.0722 * 20)) < 1e-6 &&
      bare.FOL === 0 &&
      Math.abs(bare.GR - 80 / 90) < 1e-9 &&
      bare.BARE === 1;
    console.log(JSON.stringify({ green, bare, ok }));
    process.exit(ok ? 0 : 1);
  }
  const bandIdx = args.indexOf('--band');
  let band = 'bottom';
  if (bandIdx >= 0) {
    band = args[bandIdx + 1];
    if (band !== 'bottom' && band !== 'middle') {
      console.error('usage: --band bottom|middle');
      process.exit(2);
    }
    args.splice(bandIdx, 2);
  }
  if (args.length === 0) {
    console.error('usage: node tools/near_stats.mjs [--band bottom|middle] <png|jpg> [...] | --selftest');
    process.exit(2);
  }
  for (const a of args) {
    const f = await loadRgb(resolve(a));
    const s = nearStats(f.rgb, f.width, f.height, band);
    console.log(
      `${a.split('/').pop()}\tband ${band}\tFOL ${s.FOL.toFixed(3)}\tGR ${s.GR.toFixed(3)}\tLUMA ${s.LUMA.toFixed(1)}\tBARE ${s.BARE.toFixed(3)}`
    );
  }
}

// PNG path kept for callers that want a decoded PNG object (shots harness).
export function pngToRgb(png) {
  return { rgb: png.data, width: png.width, height: png.height };
}
export { PNG };

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(String(e));
    process.exit(1);
  });
}
