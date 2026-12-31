/* probe_plates.mjs - measure "hard straight-edged flat plates in the ground".
 *
 * Why: a far-LOD terrain whose shading loses its variation draws each CDLOD
 * tile as one flat facet, and the eye reads a grid of straight-edged plates
 * instead of ground. Comparing that by eye across
 * commits costs one image read each, so this prints a number a bisect can run
 * unattended on (`git bisect run`).
 *
 * Metric - straight lines, not "flat areas" (a smooth distant hillside is flat
 * too, which made an earlier version of this probe useless): Sobel the luma in
 * the GROUND band (rows 45%-92% by default, keeping the sky and the ridge
 * silhouette out), accumulate the strong-edge pixels into a Hough histogram
 * (1 degree x 2 px bins), and report the cells that hold a LONG straight run:
 *   lines   - how many histogram cells hold >= --min votes (a run of 2*votes px)
 *   longest - the longest single straight run, in image px
 *   linePx  - total length of all such runs, in px
 * Natural ground (blades, pebbles, eroded ridges) has short, curved edges; a
 * plated frame has hundreds of tile-border segments hundreds of px long.
 *
 * Usage: node tools/probe_plates.mjs shot.png [more.png ...]
 *        [--band=0.45-0.92] [--edge=0.09] [--min=90] [--json]
 * Exit code: 0 always (this is a probe; --json is what scripts parse).
 */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
const files = argv.filter((a) => !a.startsWith('--'));
const opt = (name, dflt) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : dflt;
};
const asJson = argv.includes('--json');
const edgeT = opt('edge', 0.09);
const minVotes = opt('min', 90);
const [bandLo, bandHi] = (argv.find((a) => a.startsWith('--band=')) ?? '--band=0.45-0.92')
  .slice(7)
  .split('-')
  .map(Number);

function measure(path) {
  const png = PNG.sync.read(readFileSync(path));
  const { width: w, height: h, data } = png;
  const y0 = Math.max(1, Math.floor(h * bandLo));
  const y1 = Math.min(h - 1, Math.floor(h * bandHi));
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++)
    lum[p] = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;

  const thetaBins = 180;
  const diag = Math.round(Math.hypot(w, h));
  const rhoStep = 2;
  const rhoBins = Math.ceil(diag / rhoStep) + 1;
  const acc = new Int32Array(thetaBins * rhoBins);
  const cos = new Float32Array(thetaBins);
  const sin = new Float32Array(thetaBins);
  for (let t = 0; t < thetaBins; t++) {
    const a = (t * Math.PI) / thetaBins;
    cos[t] = Math.cos(a);
    sin[t] = Math.sin(a);
  }
  for (let y = y0; y < y1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const L = lum[p];
      if (L > 0.82 || L < 0.015) continue; // blown sky/fog, shadow void
      const gx =
        lum[p - w + 1] + 2 * lum[p + 1] + lum[p + w + 1] -
        (lum[p - w - 1] + 2 * lum[p - 1] + lum[p + w - 1]);
      const gy =
        lum[p + w - 1] + 2 * lum[p + w] + lum[p + w + 1] -
        (lum[p - w - 1] + 2 * lum[p - w] + lum[p - w + 1]);
      if (Math.hypot(gx, gy) < edgeT) continue;
      // theta is the line normal; fold the gradient angle into [0,180) so a line
      // and the same line walked backwards share a bin (rho carries the sign).
      const t = ((((Math.atan2(gy, gx) * 180) / Math.PI) | 0) % 180 + 180) % 180;
      const rho = x * cos[t] + y * sin[t];
      const rBin = Math.round((rho + diag / 2) / rhoStep);
      if (rBin < 0 || rBin >= rhoBins) continue;
      acc[t * rhoBins + rBin]++;
    }
  }
  let lines = 0;
  let longest = 0;
  let linePx = 0;
  for (let i = 0; i < acc.length; i++) {
    const v = acc[i];
    if (v >= minVotes) {
      lines++;
      linePx += v * rhoStep;
      if (v * rhoStep > longest) longest = v * rhoStep;
    }
  }
  return { lines, longest, linePx };
}

const rows = files.map((f) => ({ file: f, ...measure(f) }));
if (asJson) console.log(JSON.stringify(rows));
else
  for (const r of rows)
    console.log(`${r.file}\tlines=${r.lines}\tlongest=${r.longest}px\tlinePx=${r.linePx}`);
