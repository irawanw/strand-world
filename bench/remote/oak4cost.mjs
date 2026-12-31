/* oak4cost.mjs - per-oak cost at one distance, with an optional kill-arm suffix.
 * Purpose: price the oak at the judge camera AND split the game-alone floor between
 *   terrain and grass using the existing ?tk=/?gk= fragment kill switches.
 * Inputs: base URL, distance, extra query (e.g. "tk=ALLFRAG" or "gk=ALLFRAG").
 * Outputs: one line with on/off GPU ms and the oak delta. Same camera, same browser. */
import { launchChrome } from './lib/chrome.mjs';

const base = process.argv[2] ?? 'https://strand.example.com/preview/';
const d = Number(process.argv[3] ?? 10);
const extra = process.argv[4] ?? '';
const TX = -1828, TZ = -4014, GY = 15.6;
const cx = TX + 0.6 * d, cz = TZ + 0.8 * d, cy = GY + 2 + 0.12 * d;
const pitch = Math.atan2(GY + 6 - cy, d);
const cam = `cam=${cx.toFixed(1)},${cz.toFixed(1)},${cy.toFixed(1)},0.6435,${pitch.toFixed(3)},8.4`;
const browser = await launchChrome({ extra: ['--ignore-certificate-errors'] });

async function run(q) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(base + '?bench=1&' + q + '&' + extra, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 30000));
  const s = await page.evaluate(() => globalThis.__STRAND.sampleFrames(6));
  await page.close();
  const gpu = s.gpuMs ?? {};
  return { fps: s.fps, gpu: Object.values(gpu).reduce((a, b) => a + b, 0), main: gpu.main ?? 0 };
}

const on = await run(`oak=sotm&${cam}`), off = await run(`oak=0&${cam}`);
console.log(JSON.stringify({ d, extra, on: +on.gpu.toFixed(2), off: +off.gpu.toFixed(2),
  oakMs: +(on.gpu - off.gpu).toFixed(2), fpsOn: on.fps, fpsOff: off.fps }));
await browser.close();
process.exit(0);
