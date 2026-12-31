/* edge_metric.mjs — the number behind "the ground shows hard rectangular patches".
 * Purpose: stop judging a quad by eye. Given a plate and a crop, this
 * reports how much STRAIGHT, LONG edge structure it holds, so two builds (a debug view,
 * an A/B) can be compared as numbers.
 * Method: luma -> 8 px block average (texture and grain average out, a filled quad does
 * not) -> per-block-boundary gradient -> for every column boundary, the mean |gradient|
 * over the crop's rows, and the same for rows. A quad edge is a boundary whose gradient
 * is high AND which holds across most of the crop, so each candidate is scored with
 * `strength` (mean |step| in 0..255) and `straight` (share of rows whose step is at least
 * half the peak). The headline numbers are `top` (the strongest boundary's strength) and
 * `straightTop` (its straightness), plus `quads`, the count of boundaries over the
 * threshold - one number per plate is what an A/B table needs.
 * Also prints the agreed fixed-line probe: the luma profile along x = fixed column
 * from y0 to y1, and its largest single step.
 * Usage: node tools/edge_metric.mjs <plate.png> [--crop x0,y0,x1,y1] [--json]
 *        [--line x,y0,y1]
 * Invariants: pure read of a PNG, no browser, runs on this box (AGENTS.md: no browser).
 * How to change safely: the thresholds are relative to the plate's own contrast, never
 * absolute, so a darker debug view is still comparable; keep `--json` stable, the
 * WG tables quote it. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--'));
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const CROP = (arg('crop', '') || '')
  .split(',')
  .map(Number)
  .filter((v) => Number.isFinite(v));
const JSON_OUT = argv.includes('--json');
const LINE = (arg('line', '1500,700,900') || '')
  .split(',')
  .map(Number)
  .filter((v) => Number.isFinite(v));

const png = PNG.sync.read(fs.readFileSync(file));
const x0 = CROP.length === 4 ? Math.max(0, CROP[0]) : 0;
const y0 = CROP.length === 4 ? Math.max(0, CROP[1]) : 0;
const x1 = CROP.length === 4 ? Math.min(png.width, CROP[2]) : png.width;
const y1 = CROP.length === 4 ? Math.min(png.height, CROP[3]) : png.height;
const W = x1 - x0;
const H = y1 - y0;

/** Block-averaged luma of the crop, `B`-pixel blocks. */
const B = Number(arg('block', '8'));
const gw = Math.floor(W / B);
const gh = Math.floor(H / B);
const g = new Float64Array(gw * gh);
for (let by = 0; by < gh; by++) {
  for (let bx = 0; bx < gw; bx++) {
    let s = 0;
    for (let dy = 0; dy < B; dy++) {
      for (let dx = 0; dx < B; dx++) {
        const i = ((y0 + by * B + dy) * png.width + x0 + bx * B + dx) * 4;
        s += png.data[i] * 0.2126 + png.data[i + 1] * 0.7152 + png.data[i + 2] * 0.0722;
      }
    }
    g[by * gw + bx] = s / (B * B);
  }
}

/** Column boundaries: mean |step| across the crop rows + straightness. */
function columnProfile() {
  const out = [];
  for (let bx = 1; bx < gw; bx++) {
    let sum = 0;
    const steps = [];
    for (let by = 0; by < gh; by++) {
      const d = g[by * gw + bx] - g[by * gw + bx - 1];
      steps.push(Math.abs(d));
      sum += Math.abs(d);
    }
    const mean = sum / gh;
    const peak = Math.max(...steps);
    const hold = steps.filter((v) => v >= peak * 0.5).length / gh;
    out.push({ at: x0 + bx * B, strength: +mean.toFixed(3), straight: +hold.toFixed(2) });
  }
  return out;
}
function rowProfile() {
  const out = [];
  for (let by = 1; by < gh; by++) {
    let sum = 0;
    const steps = [];
    for (let bx = 0; bx < gw; bx++) {
      const d = g[by * gw + bx] - g[(by - 1) * gw + bx];
      steps.push(Math.abs(d));
      sum += Math.abs(d);
    }
    const mean = sum / gh;
    const peak = Math.max(...steps);
    const hold = steps.filter((v) => v >= peak * 0.5).length / gw;
    out.push({ at: y0 + by * B, strength: +mean.toFixed(3), straight: +hold.toFixed(2) });
  }
  return out;
}

/** Straight-edge search at ANY orientation. The quads' edges are world lines in
 * perspective, so they converge: an axis-aligned scan can miss them entirely (the first
 * version of this metric did exactly that and reported identical numbers for two plates
 * the eye reads as different). The 8 px block grid is rotated in 5 deg steps, and for
 * every angle the strongest "line family" is scored: the mean |step| across a boundary
 * x = const times the share of that boundary's length which holds at least half the
 * peak. A filled quad gives a high product at the angle of its own edges; grain and
 * dithering give a low one, because their steps do not hold along a line. */
function rotatedFamilies() {
  const cx = gw / 2;
  const cy = gh / 2;
  const R = Math.ceil(Math.hypot(gw, gh) / 2) + 1;
  const best = [];
  for (let deg = 0; deg < 180; deg += 5) {
    const a = (deg * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // sample the rotated grid: u along the new x, v along the new y
    const side = R * 2;
    const grid = new Float64Array(side * side).fill(NaN);
    for (let v = 0; v < side; v++) {
      for (let u = 0; u < side; u++) {
        const du = u - R;
        const dv = v - R;
        const sx = Math.round(cx + du * ca - dv * sa);
        const sy = Math.round(cy + du * sa + dv * ca);
        if (sx < 0 || sy < 0 || sx >= gw || sy >= gh) continue;
        grid[v * side + u] = g[sy * gw + sx];
      }
    }
    // strongest boundary in the rotated frame
    let bestHere = { strength: 0, straight: 0, at: 0 };
    for (let u = 1; u < side; u++) {
      let sum = 0;
      let n = 0;
      let peak = 0;
      let hold = 0;
      for (let v = 0; v < side; v++) {
        const a1 = grid[v * side + u];
        const a0 = grid[v * side + u - 1];
        if (Number.isNaN(a1) || Number.isNaN(a0)) continue;
        const d = Math.abs(a1 - a0);
        sum += d;
        n++;
        if (d > peak) peak = d;
      }
      if (n < side * 0.6 || peak <= 0) continue;
      for (let v = 0; v < side; v++) {
        const a1 = grid[v * side + u];
        const a0 = grid[v * side + u - 1];
        if (Number.isNaN(a1) || Number.isNaN(a0)) continue;
        if (Math.abs(a1 - a0) >= peak * 0.5) hold++;
      }
      const mean = sum / n;
      const straight = hold / n;
      if (mean * straight > bestHere.strength * bestHere.straight) {
        bestHere = { strength: +mean.toFixed(3), straight: +straight.toFixed(2), at: u - R };
      }
    }
    best.push({ deg, ...bestHere });
  }
  best.sort((a, b) => b.strength * b.straight - a.strength * a.straight);
  return best.slice(0, 5);
}

const families = rotatedFamilies();
const cols = columnProfile();
const rows = rowProfile();
const all = [...cols.map((c) => ({ ...c, axis: 'x' })), ...rows.map((r) => ({ ...r, axis: 'y' }))];
all.sort((a, b) => b.strength - a.strength);
/* A quad edge must clear both bars: enough absolute step to be seen and enough length to
 * read as a straight line. The thresholds scale with the plate's own contrast. */
const contrast = Math.max(1, Math.max(...g) - Math.min(...g));
const QUAD_MIN = Math.max(0.35, contrast * 0.004);
const quads = all.filter((e) => e.strength >= QUAD_MIN && e.straight >= 0.5);

/** The agreed fixed-line probe: luma along a column, largest single step. */
let lineProbe = null;
if (LINE.length === 3) {
  const [lx, ly0, ly1] = LINE;
  let prev = null;
  let best = { step: 0, at: 0 };
  const profile = [];
  for (let y = Math.max(0, ly0); y < Math.min(png.height, ly1); y++) {
    let s = 0;
    let n = 0;
    for (let dx = -20; dx <= 20; dx++) {
      const x = lx + dx;
      if (x < 0 || x >= png.width) continue;
      const i = (y * png.width + x) * 4;
      s += png.data[i] * 0.2126 + png.data[i + 1] * 0.7152 + png.data[i + 2] * 0.0722;
      n++;
    }
    const l = s / Math.max(1, n);
    if (prev !== null) {
      const d = Math.abs(l - prev);
      if (d > best.step) best = { step: +d.toFixed(2), at: y };
      if (d > 0.5) profile.push([y, +d.toFixed(2)]);
    }
    prev = l;
  }
  lineProbe = { column: lx, from: ly0, to: ly1, maxStep: best.step, at: best.at, steps: profile.length };
}

const out = {
  plate: file,
  /** the strongest straight line family at ANY orientation: strength x straightness is
   * the number an A/B compares (a filled quad scores high, grain scores low) */
  familyScore: +((families[0]?.strength ?? 0) * (families[0]?.straight ?? 0)).toFixed(2),
  families,
  crop: [x0, y0, x1, y1],
  block: B,
  contrast: +contrast.toFixed(1),
  top: all[0]?.strength ?? 0,
  straightTop: all[0]?.straight ?? 0,
  quadThreshold: +QUAD_MIN.toFixed(3),
  quads: quads.length,
  edges: quads.slice(0, 8),
  lineProbe
};
if (JSON_OUT) console.log(JSON.stringify(out));
else {
  console.log(`${file} crop ${out.crop.join(',')} contrast ${out.contrast}`);
  console.log(`  top edge ${out.top} (straight ${out.straightTop}), quads ${out.quads} (threshold ${out.quadThreshold})`);
  console.log(`  straight family ${out.familyScore}: ${out.families.map((f) => `${f.deg}deg ${f.strength}x${f.straight}`).join(', ')}`);
  for (const e of out.edges) console.log(`   ${e.axis}=${e.at} strength ${e.strength} straight ${e.straight}`);
  if (lineProbe) console.log(`  line x=${lineProbe.column} y${lineProbe.from}-${lineProbe.to}: max step ${lineProbe.maxStep} at y=${lineProbe.at}, ${lineProbe.steps} steps>0.5`);
}
