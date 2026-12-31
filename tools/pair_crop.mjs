/* pair_crop.mjs - before/after triage: crop the SAME rect out of two shots of the
 * same pose and stack them (before on top, after below, 6 px gap) at an integer
 * zoom, so a look change (blade caps, a fade band) can be eyeballed at pixel level.
 * Run: node tools/pair_crop.mjs <before.png> <after.png> <x> <y> <w> <h>
 *      <out.png> [zoom=2]
 * Invariants: both inputs must be the SAME pixel size - the tool refuses otherwise,
 * because a size difference means a different `?res`, and then the pair shows the
 * resolution change, not the lever (that trap produced a fake "striped grass" read
 * on 11-06). It also prints a horizontal-stripe metric per input
 * (hf/ac = mean |row luma - its neighbour average| / mean |row luma step|; a
 * stride/capture artifact sits near 1, natural imagery below ~0.7) so a striped
 * plate is visible in the tool output instead of being blamed on the scene.
 * Throwaway tool: no gate, no thresholds, pixels only. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const [beforeP, afterP, xs, ys, ws, hs, outP, zoomS] = process.argv.slice(2);
const zoom = Math.max(1, Math.round(Number(zoomS ?? '2')));
const [x, y, w, h] = [xs, ys, ws, hs].map(Number);
const gap = 6;

/** Mean-row-luma diagnostics: {size, stripe} where stripe = hf/ac (see header). */
function diag(p, name) {
  const mean = new Float64Array(p.height);
  for (let yy = 0; yy < p.height; yy++) {
    let s = 0;
    for (let xx = 0; xx < p.width; xx++) {
      const i = (yy * p.width + xx) << 2;
      s += 0.2126 * p.data[i] + 0.7152 * p.data[i + 1] + 0.0722 * p.data[i + 2];
    }
    mean[yy] = s / p.width;
  }
  let hf = 0;
  let ac = 0;
  for (let yy = 1; yy < p.height - 1; yy++) {
    hf += Math.abs(mean[yy] - (mean[yy - 1] + mean[yy + 1]) / 2);
    ac += Math.abs(mean[yy] - mean[yy - 1]);
  }
  console.log(`  ${name}: ${p.width}x${p.height} stripe ${(hf / Math.max(1, ac)).toFixed(3)}`);
  return p;
}

const a = diag(PNG.sync.read(fs.readFileSync(beforeP)), 'before');
const b = diag(PNG.sync.read(fs.readFileSync(afterP)), 'after');
if (a.width !== b.width || a.height !== b.height) {
  throw new Error(`pair_crop: inputs differ in size (${a.width}x${a.height} vs ` +
    `${b.width}x${b.height}) - they were shot at different ?res, so a crop pair of ` +
    `them compares resolution, not the lever. Re-shoot both at the same res.`);
}
if (x < 0 || y < 0 || x + w > a.width || y + h > a.height) {
  throw new Error(`pair_crop: rect ${x},${y} ${w}x${h} outside ${a.width}x${a.height}`);
}

const cw = w * zoom;
const ch = h * zoom;
const out = new PNG({ width: cw, height: ch * 2 + gap });
out.data.fill(0);

/** Nearest-zoom crop of `src` pasted with its top-left at (0, dstTop) in `out`. */
function crop(src, dstTop) {
  for (let yy = 0; yy < ch; yy++) {
    const sy = y + ((yy / zoom) | 0);
    for (let xx = 0; xx < cw; xx++) {
      const s = (sy * src.width + x + ((xx / zoom) | 0)) << 2;
      const d = ((dstTop + yy) * cw + xx) << 2;
      out.data[d] = src.data[s];
      out.data[d + 1] = src.data[s + 1];
      out.data[d + 2] = src.data[s + 2];
      out.data[d + 3] = 255;
    }
  }
}
crop(a, 0);
crop(b, ch + gap);
fs.writeFileSync(outP, PNG.sync.write(out));
console.log(`wrote ${outP} (${cw}x${ch * 2 + gap}, rect ${x},${y} ${w}x${h}, zoom ${zoom}, before top / after bottom)`);
