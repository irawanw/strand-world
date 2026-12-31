/* rp3_fly.mjs - RP3 (planner 07:45): the FLIGHT arm recorder at the user's cam.
 * The user's report is temporal ("fly dashed grass", fps 35.7 mid-move), so one
 * still proves nothing: hold W for 2 s and record EVERY rendered frame over the
 * grass-mid + terrain-mid crop, then per frame count (a) HOT px - the RP2 dot
 * metric (luma - 9x9 mean > 55, computed in-page by frameRec) and (b) FLICKER -
 * changed px vs the previous frame (LUMA_TH 24) restricted to frames whose pose
 * step is small, which is what "dashed" is. One arm per call (`--arm a --q ...`);
 * the wrapper names the arms. Outputs <out>/<arm>.json (rows + summary) and
 * <out>/<arm>.jpg (24-frame sheet at 3x, caption `f<frame> h<hot> c<changed>`).
 * Raw stays on the 3060 (RP1 rule). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, warmSettleQuiet, runStrandProbe } from './lib/harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv;
const arg = (n, d) => flag(argv, n, d);
const SEED = arg('--seed', '7');
const ARM = arg('--arm', 'a');
const QEXTRA = arg('--q', '');
const HOLD_MS = Number(arg('--hold', '2000'));
const CAM = arg('--cam', '-2061.6,-4117.4,131.3,4.3850,-1.1950,8.40');
const CROP = arg('--crop', '480,300,320,180').split(',').map(Number);
const STEP_MAX = Number(arg('--stepMax', '99')); // metres/frame: "small pose step"
const OUT = arg('--out', '/var/tmp/strand/rp3');
const SHOT1 = arg('--shot1to1', ''); // RP3: save a full 1:1 frame (deviceScaleFactor 1) at the end of the W hold
const VP = { width: 1088, height: 680, deviceScaleFactor: 1 };
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log('[rp3fly]', ...a);
const synthKey = (page, type, code) =>
  page.evaluate(`window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', bubbles: true }))`);

const summary = await runStrandProbe(
  {
    root: ROOT, seed: Number(SEED),
    query: `&debug=1&cam=${CAM}${QEXTRA}`,
    viewport: VP, onError: (t, m) => log('pageerr', t, m)
  },
  async ({ page, backend }) => {
    await warmSettleQuiet(page, log);
    const mode = await page.evaluate(
      "(() => window.__APP?.systems.find((s) => s.rig)?.rig?.mode ?? 'n/a')()");
    await page.mouse.click(544, 340);
    // Arm (e) runs the PRE-RP1 build, which has no frameRec at all (it arrived in
    // P2g): fall back to 8 clipped screenshots through the W hold - visual proof,
    // no per-frame metric (hot/flick report -1 for that arm).
    const hasRec = await page.evaluate('typeof window.__STRAND?.frameRecStart === "function"');
    if (!hasRec) {
      const shots = [];
      await synthKey(page, 'keydown', 'KeyW');
      for (let i = 0; i < 8; i++) {
        const cam = await page.evaluate(
          '(() => { const i = window.__STRAND.info(); return [i.camX, i.camY, i.camZ]; })()');
        shots.push({ f: i, cam, png: (await page.screenshot({
          clip: { x: CROP[0], y: CROP[1], width: CROP[2], height: CROP[3] }
        })).toString('base64') });
        await new Promise((r) => setTimeout(r, 240));
      }
      await synthKey(page, 'keyup', 'KeyW');
      for (const s of shots)
        fs.writeFileSync(path.join(OUT, `${ARM}_f${s.f}.png`), Buffer.from(s.png, 'base64'));
      const moved = Math.hypot(shots.at(-1).cam[0] - shots[0].cam[0], shots.at(-1).cam[2] - shots[0].cam[2]);
      fs.writeFileSync(path.join(OUT, `${ARM}.json`),
        JSON.stringify({ arm: ARM, q: QEXTRA, shots: shots.map((s) => ({ f: s.f, cam: s.cam })) }));
      return {
        arm: ARM, backend: backend.actual, rigMode: mode, frames: shots.length,
        movedM: +moved.toFixed(1), hotMed: -1, hotMax: -1, flickMed: -1, flickMax: -1,
        flickFrames: -1, cropPx: CROP[2] * CROP[3], note: 'screenshot fallback (no frameRec pre-RP1)'
      };
    }
    await page.evaluate(
      `window.__STRAND.frameRecStart({ crops: [{ x: ${CROP[0]}, y: ${CROP[1]}, w: ${CROP[2]}, h: ${CROP[3]} }],
        maxFrames: 150, keepRaw: true })`
    );
    await synthKey(page, 'keydown', 'KeyW');
    await new Promise((r) => setTimeout(r, HOLD_MS));
    await synthKey(page, 'keyup', 'KeyW');
    await new Promise((r) => setTimeout(r, 250));
    if (SHOT1) fs.writeFileSync(path.join(OUT, SHOT1), await page.screenshot());
    const rows = await page.evaluate('window.__STRAND.frameRec.get(false).then((g) => g.rows)');
    const jpg = await page.evaluate(
      `window.__STRAND.frameRec.sheet(2, 24, 3, 12,
        (r) => 'f' + r.f + ' h' + (r.crops[0]?.hot ?? -1) + ' c' + (r.crops[0]?.ch ?? -1))`
    );
    await page.evaluate('window.__STRAND.frameRecStop()');
    const med = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : -1);
    // Pose step per frame; flicker counts only where the camera barely moved, so a
    // moving world scrolling past is not counted as "dashed".
    const step = rows.map((r, i) =>
      i === 0 ? 0 : Math.hypot(r.cam[0] - rows[i - 1].cam[0], r.cam[1] - rows[i - 1].cam[1], r.cam[2] - rows[i - 1].cam[2]));
    const hot = rows.slice(2).map((r) => r.crops[0]?.hot ?? -1).filter((v) => v >= 0);
    const flick = rows.slice(2).filter((_, i) => step[i + 2] <= STEP_MAX)
      .map((r) => r.crops[0]?.ch ?? -1).filter((v) => v >= 0);
    const moved = rows.length > 1 ? Math.hypot(rows.at(-1).cam[0] - rows[0].cam[0], rows.at(-1).cam[2] - rows[0].cam[2]) : 0;
    fs.writeFileSync(path.join(OUT, `${ARM}.json`), JSON.stringify({ arm: ARM, q: QEXTRA, rows }));
    if (jpg) fs.writeFileSync(path.join(OUT, `${ARM}.jpg`), Buffer.from(jpg.split(',')[1], 'base64'));
    return {
      arm: ARM, backend: backend.actual, rigMode: mode, frames: rows.length, movedM: +moved.toFixed(1),
      hotMed: med(hot), hotMax: hot.length ? Math.max(...hot) : -1,
      flickMed: med(flick), flickMax: flick.length ? Math.max(...flick) : -1, flickFrames: flick.length,
      cropPx: CROP[2] * CROP[3]
    };
  }
);
console.log(JSON.stringify(summary));
