/* rebuild_diff.mjs - the decisive grass-rebuild determinism test (11-06 repro:
 * the near band pops when the grass field rebuilds mid-walk).
 * Method: settle at a fixed camera with `?wind=0` (the pose wind pin - it
 * rewrites WIND_V1 on every setPose, so blade sway amplitude is 0 and a frame
 * diff is FIELD CONTENT only, no wind phase).
 * Capture A. Then force N grass rebuilds through `__STRAND.forceRebuild()`
 * (same seed, same camera: the rebuild MUST produce the identical field) and
 * capture B_i after each, advancing the sim a fixed number of steps so the
 * rebuild frame actually runs. Per rebuild report the near-band pixel diff
 * (max abs channel delta, changed-pixel fraction, band mean-luma delta) plus
 * `rebuildsPerS` to prove the rebuild really ran. Verdict: maxAbs == 0 on
 * every rebuild = deterministic field; any changed pixel = the rebuild
 * re-randomizes what the camera sees = the pop the user reported.
 * Usage: node rebuild_diff.mjs --out shots/rebuild/L --label L
 *        [--res 1280x800] [--seed 7] [--query '&wind=0'] [--rebuilds 3]
 *        [--cam 'x,z,y,yaw,pitch,tHours'] [--band x0,y0,x1,y1] [--steps 6]
 * Output: <out>/a.png, <out>/b<i>.png, <out>/rebuild_diff.json; stdout LAST
 * line = the JSON summary. Chrome is closed on exit; the flock is taken by
 * the local driver (tools/rebuild_diff.mjs). */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import {
  flag, warmSettleQuiet, runStrandProbe
} from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import { regionLuma } from './lib/seam.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'rebuild');
const OUT = arg('--out', 'shots/rebuild/run');
const RES = arg('--res', '1280x800');
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '&wind=0');
const REBUILDS = Number(arg('--rebuilds', '3'));
/* The worm cam of the repro (grass-rich, near band fills the lower frame). */
const CAM = arg('--cam', '-1861.5,-4315.0,63.5,1.3400,-0.1000,8.40');
/* Near band: bottom 40 % of the frame - where the <8 m sward the user watched
 * lives; the sky/cloud drift (uTime still advances) stays out of it. */
const BAND = arg('--band', '0,480,1280,800').split(',').map(Number);
/* Fixed sim steps between capture and rebuild-capture: enough frames for the
 * dirty flag to be consumed and the new field to draw, deterministic. */
const ADV = Number(arg('--steps', '6'));
const [VW, VH] = RES.split('x').map(Number);
const VP = { width: VW, height: VH, deviceScaleFactor: 1 };
const log = (...a) => console.error('[rebuild]', ...a);
fs.mkdirSync(OUT, { recursive: true });

const poseOf = (cam) => {
  const [x, z, y, yaw, pitch, tHours] = cam.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: tHours / 24 };
};

/** Channel-wise diff of two same-size PNGs over the band rect. */
function bandDiff(fileA, fileB, band) {
  const a = PNG.sync.read(fs.readFileSync(fileA));
  const b = PNG.sync.read(fs.readFileSync(fileB));
  if (a.width !== b.width || a.height !== b.height) return { error: 'size' };
  const [x0, y0, x1, y1] = band;
  let maxAbs = 0;
  let changed = 0;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (a.width * y + x) << 2;
      let d = 0;
      for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.data[i + k] - b.data[i + k]));
      if (d > 0) changed++;
      maxAbs = Math.max(maxAbs, d);
      total++;
    }
  }
  return { maxAbs, changedFrac: +(changed / total).toFixed(6), changedPx: changed };
}

const luma = (file) => regionLuma(PNG.sync.read(fs.readFileSync(file)), BAND);

const summary = await runStrandProbe(
  { root: ROOT, seed: SEED, query: QUERY, viewport: VP, onError: (t, m) => log('pageerr', t, m) },
  async ({ page, backend }) => {
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poseOf(CAM))})`);
    log('url', await page.evaluate('location.search'));
    await warmSettleQuiet(page, log);

    const windMps = await page.evaluate('window.__STRAND.info().wind.meanMps');
    const fileA = path.join(OUT, 'a.png');
    await savePng(page, backend, fileA);
    const lumaA = luma(fileA);

    const rows = [];
    for (let i = 1; i <= REBUILDS; i++) {
      const n = await page.evaluate('window.__STRAND.info().simSteps');
      await page.evaluate('window.__STRAND.forceRebuild()');
      await page.evaluate(`window.__STRAND.stepTo(${n + ADV})`);
      const rebuildsPerS = await page.evaluate('window.__STRAND.info().grass.rebuildsPerS');
      const fileB = path.join(OUT, `b${i}.png`);
      await savePng(page, backend, fileB);
      const diff = bandDiff(fileA, fileB, BAND);
      const row = {
        i, ...diff, rebuildsPerS,
        bandLumaA: +lumaA.toFixed(4), bandLumaB: +luma(fileB).toFixed(4)
      };
      row.bandLumaDelta = +(row.bandLumaB - row.bandLumaA).toFixed(4);
      rows.push(row);
      log('rebuild', i, JSON.stringify(row));
    }
    const ok = rows.every((r) => r.maxAbs === 0);
    const result = { label: LABEL, query: QUERY, cam: CAM, band: BAND, windMps, adv: ADV, rows, ok };
    fs.writeFileSync(path.join(OUT, 'rebuild_diff.json'), JSON.stringify(result, null, 2));
    return result;
  }
);
console.log(JSON.stringify(summary));
