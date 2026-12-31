/* zoom.mjs - cut a rectangle out of a shot and scale it up, nearest-neighbour,
 * so a single flower head (a ~90 px disc) can be judged pixel by pixel instead
 * of being downscaled by the image viewer. Nearest keeps individual pixels
 * readable, which is the point: lattice periods, throats, dither.
 * Run: node tools/zoom.mjs <in.png> <x0> <y0> <w> <h> <scale> <out.png>
 * Throwaway triage tool: no build step, no state, reads one PNG writes one PNG. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const [inPath, x0s, y0s, ws, hs, ss, outPath] = process.argv.slice(2);
const src = PNG.sync.read(fs.readFileSync(inPath));
const x0 = Number(x0s);
const y0 = Number(y0s);
const w = Number(ws);
const h = Number(hs);
const s = Number(ss);
if ([x0, y0, w, h, s].some((n) => !Number.isFinite(n)) || s < 1) {
  console.error('usage: zoom.mjs <in.png> <x0> <y0> <w> <h> <scale> <out.png>');
  process.exit(1);
}
if (x0 < 0 || y0 < 0 || x0 + w > src.width || y0 + h > src.height) {
  console.error(`rect ${x0},${y0} ${w}x${h} outside ${src.width}x${src.height}`);
  process.exit(1);
}
const out = new PNG({ width: w * s, height: h * s });
for (let y = 0; y < h * s; y++) {
  for (let x = 0; x < w * s; x++) {
    const si = ((y0 + ((y / s) | 0)) * src.width + (x0 + ((x / s) | 0))) * 4;
    const di = (y * out.width + x) * 4;
    out.data[di] = src.data[si];
    out.data[di + 1] = src.data[si + 1];
    out.data[di + 2] = src.data[si + 2];
    out.data[di + 3] = 255;
  }
}
fs.writeFileSync(outPath, PNG.sync.write(out));
console.log(`${outPath} ${out.width}x${out.height}`);
