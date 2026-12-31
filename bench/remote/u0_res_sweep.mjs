/* u0_res_sweep.mjs - ROADMAP U step U0: measure whether resolution is the lever.
 *
 * Purpose: one boot per (cam, res) arm; read GPU ms per pass from sampleFrames().
 *   res is a boot-time setPixelRatio, so each arm needs its own page.
 * Inputs: none (URL base + cam/res table below). Output: one U0 line per arm (JSON).
 * Invariants: one Chrome, closed on exit; same settle for every arm; under the golden
 *   flock (the driver runs it there). Each arm is a separate boot to avoid res leaking.
 * How to change safely: edit the CAM/RES tables only; keep the per-pass gpuMs keys intact.
 */
import { launchChrome } from './lib/chrome.mjs';

const BASE = 'https://strand.example.com/preview/';
const CAMS = ['poc_ground', 'poc_meadow', 'poc_aerial', 'poc_oak'];
const RES = [1.0, 0.67, 0.5];
const SETTLE = 18000;

const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  for (const cam of CAMS) {
    for (const res of RES) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1600, height: 900 });
      const url = `${BASE}?real=1&poc=1&pocCam=${cam}&res=${res}&bench=1&wind=6`;
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 120000 });
        await page.waitForFunction('!!window.__STRAND', { timeout: 180000 });
        await new Promise((r) => setTimeout(r, SETTLE));
        const s = await page.evaluate(() => globalThis.__STRAND.sampleFrames(5));
        const g = s.gpuMs ?? {};
        const pick = (k) => +(g[k] ?? 0).toFixed(2);
        console.log('U0', JSON.stringify({
          cam, res, fps: +(s.fps ?? 0).toFixed(1),
          main: pick('main'), shadow: pick('r:shadow'), post: pick('r:post'),
          seaSim: pick('sea.sim'), refract: pick('sea.refract'), reflect: pick('sea.reflect')
        }));
      } catch (e) {
        console.log('U0', JSON.stringify({ cam, res, error: String(e).slice(0, 160) }));
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(0);
