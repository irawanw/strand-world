/* seg_direct.mjs - GPU segment sweep against the DEPLOYED preview URL, on the 3060.
 * Purpose: price every drawing system in one boot without a local server (the
 * other sweep harness needs a dist/ server, which the deploy-box rules forbid).
 * Output: one SEGMENTS json line; diagnostics on stderr. */
import { launchChrome, closeChrome } from './lib/chrome.mjs';
import { CONVERGED, GPU_REPORT_POLL } from './lib/page.mjs';

const URL = process.argv[2] || 'https://strand.example.com/preview/?real=1&pocCam=poc_real&bench=1';
const FRAMES = 20;
const browser = await launchChrome({ gpu: 'webgl', angle: 'gl-egl', uncapped: true, extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 60000 });
  await page.evaluate('window.__STRAND.ready');
  await page.waitForFunction(CONVERGED, { timeout: 180000 });
  const f0 = await page.evaluate('window.__STRAND.info().appFrames');
  const states = await page.evaluate(`window.__STRAND.startGpuSweep(${FRAMES})`);
  await page.waitForFunction(`window.__STRAND.info().appFrames >= ${f0 + states.length * FRAMES + 40}`, { timeout: 300000 });
  const rep = await page.evaluate(GPU_REPORT_POLL);
  console.log('SEGMENTS', JSON.stringify({ states, segments: rep.segments, outstanding: rep.outstanding }));
} finally {
  await closeChrome(browser);
}
process.exit(0);
