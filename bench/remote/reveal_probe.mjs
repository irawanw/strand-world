/* reveal_probe.mjs - does a cell that lands mid-walk ARRIVE (dither ramp) or
 * POP (full strength in one frame)? The cell stream rebuilds every
 * `rebuildDistM` metres, so the frames right after a rebuild step are the first
 * frames the new cells draw. The stream stamps every record of a landing cell
 * with its arrival clock (world/scatter/scatter.ts I_BIRTH) and
 * shaders/lib/vegReveal.glsl ramps the keep gate from it over `uRevealS` -
 * this measures whether that ramp is real on a real GPU.
 *
 * Method: settle at a bush-rich pose, walk `--steps` steps of `--stepM` m
 * (crossing several rebuilds). At EVERY step capture a burst right after
 * setPose (NO settle: frames +1, +2, +4, +8 - the landing window) plus the
 * settled frame (+40). Per step report the band luma of prev-settled P, each
 * burst frame F, and settled S, and `rampDone = max |F-P| / |S-P|` over the
 * burst. A POP shows the whole change in the first frame that carries the new
 * cells (rampDone ~ 1); a RAMP spreads it, so the burst stays early in
 * `uRevealS`, rampDone stays low, and the change finishes only by the settled
 * frame.
 *
 * Usage: node reveal_probe.mjs --out shots/reveal/L --label L
 *        [--res 1280x800] [--seed 7] [--query '&gNear=1'] [--steps 40]
 *        [--stepM 0.5] [--route 'x,z,y,yaw,pitch,tHours'] [--band x0,y0,x1,y1]
 * Output: <out>/s<NN>_f<k>.png + _set.png, log.jsonl; stdout LAST line = one
 * JSON summary {label, steps, popFrac, verdict}. Chrome is closed on exit;
 * the flock is taken by the local driver (tools/reveal_probe.mjs). */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import {
  flag, warmSettleQuiet, runBenchProbe
} from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import { regionLuma, walkRoute } from './lib/seam.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'reveal');
const OUT = arg('--out', 'shots/reveal/run');
const RES = arg('--res', '1280x800');
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '');
const STEPS = Number(arg('--steps', '40'));
/* 0.5 m steps: every 4th step crosses the 2 m rebuild, so a landing lands on
 * a measured step every 4th frame-burst. */
const STEPM = Number(arg('--stepM', '0.5'));
/* The user's worm-cam repro route (the ab4/ab5 walk where the row appeared at
 * once): a low camera in shrub country walking forward. */
const ROUTE = arg('--route', '-2922.7,-3865.9,450.7,3.2075,-0.4850,8.40');
/* Mid-lower band: at pitch -27.8 deg the 5-15 m ahead ground (where rebuild
 * cells land) sits here, NOT in the bottom strip (that is 0-3 m, unchanged). */
const BAND = arg('--band', '0,300,1280,700').split(',').map(Number);
/* A step only counts as a landing step if the settled frame moved this much
 * (luma) - below it there was nothing to arrive and rampDone is noise. */
const MINCHANGE = Number(arg('--minChange', '0.5'));
/* Burst ends at +8 frames ~ 0.13 s of the 0.35 s reveal: a RAMP can only be
 * ~40 % done here, a POP is 100 % done in the first frame that carries the
 * cells, so popFrac separates cleanly (POP ~1.0 vs RAMP <= ~0.4). */
const BURST = [1, 2, 4, 8];
const SETTLED_AT = 40;
const [VW, VH] = RES.split('x').map(Number);
const VP = { width: VW, height: VH, deviceScaleFactor: 1 };
const log = (...a) => console.error('[reveal]', ...a);
fs.mkdirSync(OUT, { recursive: true });

const frames = (n) =>
  `(async () => { for (let i = 0; i < ${n}; i++) await new Promise((r) => requestAnimationFrame(r)); })()`;

const luma = (file) => regionLuma(PNG.sync.read(fs.readFileSync(file)), BAND);

const [x0, z0, , yaw, pitch, tHours] = ROUTE.split(',').map(Number);
const poses = walkRoute(x0, z0, yaw, pitch, tHours, STEPM, STEPM * STEPS);

const summary = await runBenchProbe(
  {
    root: ROOT,
    query: `bench=1&seed=${SEED}&quality=high${QUERY}`,
    viewport: VP,
    onError: (...a) => log('pageerr', ...a)
  },
  async ({ page, backend }) => {
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poses[0])})`);
    /* golden-style settle (lib helper): warm, bootstrap settle, churn-quiet.
     * No resample: the bush stream must keep the cells it already has, the walk
     * adds the rest. */
    await warmSettleQuiet(page, log);

    let prevSet = null;
    const steps = [];
    for (let i = 0; i < poses.length; i++) {
      const pad = String(i).padStart(2, '0');
      await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poses[i])})`);
      const fr = [];
      let ran = 0;
      for (const k of BURST) {
        await page.evaluate(frames(k - ran));
        ran = k;
        const file = path.join(OUT, `s${pad}_f${k}.png`);
        await savePng(page, backend, file);
        fr.push(luma(file));
      }
      await page.evaluate(frames(SETTLED_AT - ran));
      const setFile = path.join(OUT, `s${pad}_set.png`);
      await savePng(page, backend, setFile);
      const setL = luma(setFile);
      const counts = await page.evaluate(
        '(() => { const i = window.__STRAND.info(); return { bush: i.bush.instances, grass: i.grass.blades }; })()'
      );
      const dSP = Math.abs(setL - (prevSet ?? setL));
      const rec = { i, prevSet, set: setL, fr, dSP, ...counts };
      if (prevSet !== null && dSP >= MINCHANGE) {
        rec.rampDone = Math.max(...fr.map((f) => Math.abs(f - prevSet))) / dSP;
      }
      steps.push(rec);
      fs.appendFileSync(path.join(OUT, 'log.jsonl'), JSON.stringify(rec) + '\n');
      prevSet = setL;
    }

    const landing = steps.filter((s) => s.rampDone !== undefined);
    const popFrac = landing.length ? Math.max(...landing.map((s) => s.rampDone)) : 0;
    const verdict = !landing.length ? 'no landings' : popFrac >= 0.8 ? 'POP' : popFrac <= 0.5 ? 'RAMP' : 'partial';
    return { label: LABEL, route: ROUTE, band: BAND, steps: landing.length, popFrac: +popFrac.toFixed(3), verdict };
  }
);
console.log(JSON.stringify(summary));
