/* oak4merge.mjs - plan §2.3 A/B: merged leaf buffer (forest draw) vs per-leaf instancing
 *   (the hero's sotmLeaves). Same browser, same camera, forest=0/1/2/10.
 * Inputs: base URL. Outputs: one JSON line per forest count (GPU ms, fps, tris, draws). */
import { launchChrome } from './lib/chrome.mjs';

const base = process.argv[2] ?? 'https://strand.example.com/preview/';
const TX = -1828, TZ = -4014, GY = 15.6;
const d = 10;
const cx = TX + 0.6 * d, cz = TZ + 0.8 * d, cy = GY + 2 + 0.12 * d;
const pitch = Math.atan2(GY + 6 - cy, d);
const cam = `cam=${cx.toFixed(1)},${cz.toFixed(1)},${cy.toFixed(1)},0.6435,${pitch.toFixed(3)},8.4`;
const browser = await launchChrome({ extra: ['--ignore-certificate-errors'] });

for (const n of [0, 1, 2, 10]) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(`${base}?bench=1&oaklab=1&forest=${n}&${cam}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 28000));
  const s = await page.evaluate(() => globalThis.__STRAND.sampleFrames(6));
  const gpu = s.gpuMs ?? {};
  console.log(JSON.stringify({ forest: n, fps: s.fps, gpu: +Object.values(gpu).reduce((a, b) => a + b, 0).toFixed(2),
    main: +(gpu.main ?? 0).toFixed(2), tris: s.tris, draws: s.calls }));
  await page.close();
}
await browser.close();
process.exit(0);
