/* measure_albedo.mjs - throwaway: mean linear albedo per packed ground layer, so a
 * config tint is chosen from the shipped pixels instead of a guess. Run:
 * node tools/measure_albedo.mjs  (reads public/materials/albedo/*.webp) */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = path.join(ROOT, 'public/materials/albedo');
const srgbToLinear = (c) =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

// R3 CP3.1: the id list comes out of public/materials/manifest.json, so a new layer is
// measured without editing this throwaway tool again.
const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public/materials/manifest.json'), 'utf8')
);
const ids = manifest.layers.map((l) => l.id);
for (const id of ids) {
  const { data, info } = await sharp(path.join(DIR, `${id}.webp`))
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = [0, 0, 0];
  // sample every 7th pixel: a 2K scan has 4M pixels, the mean converges long before that
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels * 7) {
    for (let c = 0; c < 3; c++) sum[c] += srgbToLinear(data[i + c] / 255);
    n++;
  }
  const lin = sum.map((s) => s / n);
  const sat = Math.max(...lin) - Math.min(...lin);
  console.log(
    `${id.padEnd(12)} lin ${lin.map((v) => v.toFixed(4)).join(' ')}  ` +
      `sat ${sat.toFixed(3)}  luma ${(0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]).toFixed(4)}`
  );
}
