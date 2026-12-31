/* wg_game_boot.mjs - R0(c): boot /preview on WebGPU and WebGL2 at the 4 POC cams,
 * report fps + backend + gpu ms from the app's own telemetry.
 * Inputs: none. Output: one WGB line per (backend,cam). One Chrome, closed on exit.
 * Invariants: the WebGPU path is a REDUCED scene (terrain+sky+player), so the two
 *   backends are not a like-for-like frame — R0 only asks "does it run, what fps".
 * How to change safely: edit CAMS/BACKENDS only.
 */
import { launchChrome } from './lib/chrome.mjs';

const BASE = 'https://strand.example.com/preview/';
const CAMS = ['poc_ground', 'poc_meadow', 'poc_aerial', 'poc_oak'];
const browser = await launchChrome({ gpu: 'webgpu', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  for (const backend of ['webgpu', 'webgl']) {
    for (const cam of CAMS) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1600, height: 900 });
      const errs = [];
      page.on('pageerror', (e) => errs.push(String(e).slice(0, 120)));
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
      const url = `${BASE}?gpu=${backend}&real=1&poc=1&pocCam=${cam}&bench=1`;
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 120000 });
        await page.waitForFunction('!!window.__STRAND', { timeout: 180000 });
        await new Promise((r) => setTimeout(r, 16000));
        const s = await page.evaluate(() => globalThis.__STRAND.sampleFrames(5));
        const info = await page.evaluate(() => globalThis.__STRAND.info());
        const g = s.gpuMs ?? {};
        console.log('WGB', JSON.stringify({
          backend, cam, fps: +(s.fps ?? 0).toFixed(1),
          main: +(g.main ?? 0).toFixed(2),
          actualBackend: info.gpu?.actual ?? info.backend ?? null,
          systems: info.systems ?? null,
          errs: errs.slice(0, 2)
        }));
      } catch (e) {
        console.log('WGB', JSON.stringify({ backend, cam, error: String(e).slice(0, 160), errs: errs.slice(0, 3) }));
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(0);
