/* oak4gate.mjs - OAK4 forest/near fps gate probe on the 3060.
 * Purpose: one harness for the judge's cameras, measuring fps and GPU ms from the game's
 *   own pass timer (?bench=1 -> __STRAND.sampleFrames) plus a plate per camera.
 * Inputs: base URL, output dir. Outputs: one JSON line per camera and a PNG in outDir.
 * Invariants: every variant is a fresh page in ONE browser (same-session A/B); no local GPU.
 * How to change safely: add cameras to the VARIANTS table, keep each query self-contained. */
import fs from 'node:fs';
import { launchChrome } from './lib/chrome.mjs';

const base = process.argv[2] ?? 'https://strand.example.com/preview/';
const out = process.argv[3] ?? '/tmp/oak4gate';
fs.mkdirSync(out, { recursive: true });
const TX = -1828, TZ = -4014, GY = 15.6;

function cam(d, lift = 2) {
  const cx = TX + 0.6 * d, cz = TZ + 0.8 * d, cy = GY + lift + 0.12 * d;
  const pitch = Math.atan2(GY + 6 - cy, d);
  return `cam=${cx.toFixed(1)},${cz.toFixed(1)},${cy.toFixed(1)},0.6435,${pitch.toFixed(3)},8.4`;
}

const extra = process.argv[4] ?? '';
const VARIANTS = [
  ['hero10', `bench=1&oaklab=1&${cam(10)}&${extra}`],
  ['forest10_walk', `bench=1&oaklab=1&forest=10&${cam(10)}&${extra}`],
  ['forest10_fly', `bench=1&oaklab=1&forest=10&${cam(35, 25)}&${extra}`]
];

const browser = await launchChrome({ extra: ['--ignore-certificate-errors'] });
try {
  for (const [name, q] of VARIANTS) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    await page.setViewport({ width: 1600, height: 900 });
    await page.goto(base + '?' + q, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 25000));
    const s = await page.evaluate(() => globalThis.__STRAND.sampleFrames(6));
    const failed = await page.evaluate(() => globalThis.__STRAND.glPrograms?.()?.failed ?? -1);
    await page.screenshot({ path: `${out}/${name}.png` });
    const gpu = s.gpuMs ?? {};
    console.log(JSON.stringify({ name, fps: s.fps, p50: s.p50, gpu: Object.values(gpu).reduce((a, b) => a + b, 0),
      segments: Object.fromEntries(Object.entries(gpu).map(([k, v]) => [k, +v.toFixed(2)])),
      failed, errors: errors.slice(0, 3) }));
    await page.close();
  }
} finally {
  await browser.close();
}
process.exit(0);
