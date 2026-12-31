/* g6_measure.mjs — grass POC measurement: variants A (today), B (`?gTuft=12`) and
 * C (`?gTuft=12&gLod=1`) on the 3060, print the table, write A|<variant> crop strips.
 *
 * Runs on THIS box; Chrome runs only on the 3060 over ssh (one at a time).
 * One shared `vite build`, then per arm:
 *   1. tools/golden.mjs --label g6A|g6B --cams tools/g6_cams.json [--query] --noBuild
 *      -> bench/golden/<arm>/{<cam>.png, golden.json: blades/fanBlades/drawn/
 *         calls/triangles per cam, captured at the settled shot frame}
 *   2. tools/pl_gpu_segments.mjs --poses <name@x:z:y:yaw:pitch:t> --tag g6a|g6b
 *      -> bench/<date>_g6a|g6b.json: fps + per-system GPU ms (grass row =
 *         main − main:grass, with its calls-drop proof)
 *   3. crops: the centre strip of every PNG -> /tmp/g6_strip_<arm>_<cam>.png
 *      and A-over-B -> /tmp/g6_pair_<cam>.png for eye check.
 *
 * Table per cam: fps, grass GPU ms, blades (slots + fan blades), patches drawn,
 * triangles, calls, then the A/B pixel diff (per-channel mean, share of pixels
 * with max-channel delta > tol).
 * How to change safely: both sub-tools already own their transport; this file
 * only sequences them and reads their JSON. Never run it while another shot
 * tool holds the box. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { nearStats } from './near_stats.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CAMS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/g6_cams.json'), 'utf8'));
const TOL = 2;
const run = (cmd, args, timeout = 1_800_000) =>
  execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout });
const log = (...a) => console.error('[g6]', ...a);

const ALL_ARMS = [
  { label: 'g6A', query: '' },
  { label: 'g6B', query: '&gTuft=12' },
  { label: 'g6C', query: '&gTuft=12&gLod=1' },
  // D: ground parallax shell (no blade geometry past 20 m). E: D + shading.
  { label: 'g6D', query: '&gShell=1' },
  { label: 'g6E', query: '&gShell=1&gShade=1' },
  // F: E + the ridge cull (grassHorizon.ts)
  { label: 'g6F', query: '&gShell=1&gShade=1&gHorizon=1' },
  // far shell: stroke tip texture + the blade field cut at far.cutM (far.ts)
  { label: 'g7FAR', query: '&gFar=1' },
  // near boost: taller/wider/denser near blades + shell carpet (nearBoost.ts)
  { label: 'g7NEAR', query: '&gNear=1' },
  // blade-only bisect: same blades, shell band NOT pulled in (cost split)
  { label: 'g7NEAR2', query: '&gNear=2' },
  // the combined look candidate: far shell + near boost + shading
  { label: 'g7LOOK', query: '&gFar=1&gNear=1&gShade=1' }
];
const selAt = process.argv.indexOf('--arms');
/* A selector is the arm label (`g7LOOK`) or its suffix (`LOOK`) - but only when
 * the suffix is unique: a duplicated suffix once cost 5 min of the 3060 and a
 * mislabeled baseline. */
const SUFFIX = (a) => a.label.replace(/^g\d/, '');
const SELS = selAt > 0 ? process.argv[selAt + 1].toUpperCase().split(',') : null;
const ARMS = !SELS
  ? ALL_ARMS
  : ALL_ARMS.filter((a) =>
    SELS.includes(a.label.toUpperCase()) ||
    (SELS.includes(SUFFIX(a)) &&
      ALL_ARMS.filter((b) => SUFFIX(b) === SUFFIX(a)).length === 1));
if (selAt > 0 && ARMS.length === 0) {
  log(`no arm matches '${SELS.join(',')}'. labels: ${ALL_ARMS.map((a) => a.label).join(' ')}`);
  process.exit(1);
}
// one build for both arms; the sub-tools run with --noBuild/--no-build
log('build');
run('nice', ['-n', '10', 'npx', 'vite', 'build', '--logLevel', 'error']);

/** `ref01@x:z:y:yaw:pitch:t` for gpu_segments (colon-separated: --poses splits
 * on commas, and a page booted at the cam is the golden-image invariant). */
const camSpec = (c) => `${c.name}@${c.cam.split(',').join(':')}`;
/** variant X vs variant A per-pixel diff: per-channel mean + share over TOL. */
function diff(pngA, pngX) {
  let over = 0;
  const chan = [0, 0, 0];
  const n = Math.min(pngA.width, pngX.width) * Math.min(pngA.height, pngX.height);
  for (let i = 0; i < n * 4; i += 4) {
    let mx = 0;
    for (let k = 0; k < 3; k++) {
      const d = Math.abs(pngA.data[i + k] - pngX.data[i + k]);
      chan[k] += d;
      if (d > mx) mx = d;
    }
    if (mx > TOL) over++;
  }
  return { dR: +(chan[0] / n).toFixed(3), dG: +(chan[1] / n).toFixed(3),
    dB: +(chan[2] / n).toFixed(3), share: +((over / n) * 100).toFixed(2) };
}

for (const arm of ARMS) {
  log('golden', arm.label, arm.query || '(no query)');
  run('node', ['tools/golden.mjs', '--label', arm.label, '--cams', 'tools/g6_cams.json',
    ...(arm.query ? ['--query', arm.query] : []), '--noBuild']);
  log('segments', arm.label);
  run('node', ['tools/pl_gpu_segments.mjs', '--poses', CAMS.map(camSpec).join(','),
    '--res', '1920x810', '--tag', arm.label.toLowerCase(), '--no-build',
    ...(arm.query ? ['--query', arm.query] : [])]);
}

const date = new Date().toISOString().slice(0, 10);
const stats = (arm) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, 'bench/golden', arm, 'golden.json'), 'utf8'));
const segs = (arm) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', `${date}_${arm.toLowerCase()}.json`), 'utf8'));

/** Centre strip: the middle 40 % of the width x the band 45-85 % of the height
 * - the ground the grass fills at the worm cams, without the sky. */
function strip(png) {
  const x0 = Math.round(png.width * 0.3);
  const w = Math.round(png.width * 0.4);
  const y0 = Math.round(png.height * 0.45);
  const h = Math.round(png.height * 0.4);
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(png, out, x0, y0, w, h, 0, 0);
  return out;
}

/** Stack A over B with a 4 px gap so reads one file per cam. */
function stack(a, b) {
  const out = new PNG({ width: a.width, height: a.height * 2 + 4 });
  PNG.bitblt(a, out, 0, 0, a.width, a.height, 0, 0);
  PNG.bitblt(b, out, 0, 0, b.width, b.height, 0, a.height + 4);
  return out;
}

const rows = [];
for (const cam of CAMS) {
  const armData = ARMS.map((arm) => ({
    arm,
    st: stats(arm.label).cams.find((c) => c.name === cam.name),
    p: segs(arm.label).poses[cam.name],
    png: PNG.sync.read(fs.readFileSync(path.join(ROOT, 'bench/golden', arm.label, `${cam.name}.png`)))
  }));
  const grass = (p) => (p?.segments?.main ?? NaN) - (p?.segments?.['main:grass'] ?? NaN);
  // image gates (docs/G6_GRASS_POC.md) on the bottom third: FOL/GR/LUMA/BARE
  // from the near_stats definition; straw = warm bright pixels (R > G,
  // R > B, luma > 55) of the band - the dry-blade share.
  const gates = (png) => {
    const rgb = new Uint8ClampedArray(png.width * png.height * 3);
    for (let i = 0, j = 0; i < png.data.length; i += 4, j += 3) {
      rgb[j] = png.data[i]; rgb[j + 1] = png.data[i + 1]; rgb[j + 2] = png.data[i + 2];
    }
    const s = nearStats(rgb, png.width, png.height, 'bottom');
    const y0 = Math.floor((png.height * 2) / 3);
    let straw = 0, np = 0;
    for (let y = y0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const i = (y * png.width + x) * 3;
        const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
        if (r > g && r > b && 0.2126 * r + 0.7152 * g + 0.0722 * b > 55) straw++;
        np++;
      }
    }
    return `FOL ${s.FOL.toFixed(3)} GR ${s.GR.toFixed(2)} BARE ${s.BARE.toFixed(3)} straw ${(straw / np).toFixed(3)}`;
  };
  const sA = strip(armData[0].png);
  for (const d of armData) {
    const s = strip(d.png);
    fs.writeFileSync(`/tmp/g6_strip_${d.arm.label}_${cam.name}.png`, PNG.sync.write(s));
    if (d !== armData[0]) {
      fs.writeFileSync(`/tmp/g6_pair_${d.arm.label}_${cam.name}.png`, PNG.sync.write(stack(sA, s)));
    }
  }
  const row = { cam: cam.name };
  for (const d of armData) {
    const s = d.arm.label.slice(2); // A / B / C
    row[`fps${s}`] = d.p?.fps;
    row[`grass${s}`] = +grass(d.p).toFixed(2);
    row[`blades${s}`] = d.st?.blades;
    row[`fan${s}`] = d.st?.fanBlades;
    row[`drawn${s}`] = d.st?.drawn;
    row[`tris${s}`] = d.st?.triangles;
    row[`calls${s}`] = d.st?.calls;
    row[`hc${s}`] = d.st?.horizonCulled;
    row[`cand${s}`] = d.st?.candidates;
  }
  for (const d of armData.slice(1)) {
    const s = d.arm.label.slice(2);
    const df = diff(armData[0].png, d.png);
    row[`dR${s}`] = df.dR;
    row[`dG${s}`] = df.dG;
    row[`dB${s}`] = df.dB;
    row[`share${s}`] = df.share;
  }
  for (const d of armData) row[`gates${d.arm.label.slice(2)}`] = gates(d.png);
  rows.push(row);
}

console.log(Object.keys(rows[0]).join('\t'));
for (const r of rows) console.log(Object.values(r).join('\t'));
console.log('crops: /tmp/g6_strip_<arm>_<cam>.png, /tmp/g6_pair_<arm>_<cam>.png (A over arm)');
