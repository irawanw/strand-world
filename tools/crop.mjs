/* crop.mjs - throwaway shot triage: write a horizontal band of a PNG so a
 * suspicious region (e.g. what skyBelowPct is counting) can be looked at
 * directly. Run: node tools/crop.mjs <in.png> <y0> <y1> <out.png> */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const [inPath, y0s, y1s, outPath] = process.argv.slice(2);
const src = PNG.sync.read(fs.readFileSync(inPath));
const y0 = Number(y0s);
const y1 = Math.min(Number(y1s), src.height);
const out = new PNG({ width: src.width, height: y1 - y0 });
for (let y = y0; y < y1; y++) {
  for (let x = 0; x < src.width; x++) {
    const s = (y * src.width + x) << 2;
    const d = ((y - y0) * src.width + x) << 2;
    out.data[d] = src.data[s];
    out.data[d + 1] = src.data[s + 1];
    out.data[d + 2] = src.data[s + 2];
    out.data[d + 3] = 255;
  }
}
fs.writeFileSync(outPath, PNG.sync.write(out));
console.log(`wrote ${outPath} (${out.width}x${out.height}, rows ${y0}-${y1})`);
