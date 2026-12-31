// oakcost.mjs - OAK4 Step A: per-oak GPU ms by distance. Same ?cam with oak on vs off, GPU ms
// from the game's own pass timer (?bench=1). `--json` prints one machine-readable row per distance;
// the default prints the human table. Runs on the 3060 against the PUBLIC /preview URL.
// Usage: node oakcost.mjs <base-url> [d,d,...] [--json]
import { launchChrome } from './lib/chrome.mjs';
const args = process.argv.slice(2);
const json = args.includes('--json');
const base = args.find((a) => !a.startsWith('--') && !/^[\d,]+$/.test(a)) ?? 'https://strand.example.com/preview/';
const dists = (args.find((a) => /^[\d,]+$/.test(a)) ?? '10,25,60,120,250').split(',').map(Number);
const TX = -1828, TZ = -4014, GY = 15.6;
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'] });
const run = async (q) => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(base + '?bench=1&' + q, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 20000)); // shorter wait than the original 40 s; 6 s sample
  const r = await page.evaluate(() => window.__STRAND.sampleFrames(6));
  await page.close();
  const g = r.gpuMs || {};
  const total = Object.values(g).reduce((a, b) => a + b, 0);
  return { fps: r.fps, p50: r.p50, gpu: total, g };
};
const rows = [];
for (const d of dists) {
  const cx = TX + 0.6 * d, cz = TZ + 0.8 * d, cy = GY + 2 + 0.12 * d;
  const pitch = Math.atan2(GY + 6 - cy, d);
  const cam = `cam=${cx.toFixed(1)},${cz.toFixed(1)},${cy.toFixed(1)},0.6435,${pitch.toFixed(3)},8.4`;
  const on = await run('oak=sotm&' + cam), off = await run('oak=0&' + cam);
  const row = { d, on: { fps: on.fps, p50: on.p50, gpu: on.gpu }, off: { fps: off.fps, p50: off.p50, gpu: off.gpu },
    oakMs: on.gpu - off.gpu, frameMs: on.p50 - off.p50, segments: on.g };
  rows.push(row);
  if (!json) {
    console.log(`d=${d} on: fps ${on.fps.toFixed(1)} p50 ${on.p50.toFixed(1)} gpu ${on.gpu.toFixed(2)} | off: fps ${off.fps.toFixed(1)} p50 ${off.p50.toFixed(1)} gpu ${off.gpu.toFixed(2)} | oak = ${row.oakMs.toFixed(2)} ms GPU, frame ${row.frameMs.toFixed(1)} ms`);
    if (d === 10) console.log('segments on', JSON.stringify(Object.fromEntries(Object.entries(on.g).map(([k, v]) => [k, +v.toFixed(2)]))));
  }
}
if (json) console.log(JSON.stringify(rows));
await browser.close();
process.exit(0);
