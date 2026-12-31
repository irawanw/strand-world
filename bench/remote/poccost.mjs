/* poccost.mjs - WORLD-POC P1 cost harness: per-pass GPU ms at the 4 judge cams.
 *
 * Purpose: one browser session per cam, empty proof square (?poc=1 => old veg removed inside it),
 * and the game's OWN pass timer (?bench=1) for the per-pass ms breakdown. `--off` appends kill
 * params (e.g. `gk=0,tk=0,bk=0,scatterKill=0`) so a later step can price per-kind on/off A/B.
 * Inputs: base URL, --cams, --off, --json, optional out dir for plates.
 * Outputs: one row per cam - fps, p50, per-segment gpuMs, renderer.info (calls/tris).
 * Invariants: same launch flags as the other 3060 harnesses; --ignore-certificate-errors for the
 *   deployed TLS site; wind frozen (wind=0) so the baseline is deterministic.
 * Usage: node poccost.mjs <base-url> [outdir] [--cams a,b,c,d] [--off k=v,...] [--json]
 */
import fs from 'node:fs';
import { launchChrome } from './lib/chrome.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const base = args.find((a) => !a.startsWith('--')) ?? 'https://strand.example.com/preview/';
const outIdx = args.findIndex((a) => !a.startsWith('--') && a !== base && !/^cams|^off/.test(a));
const out = args[outIdx] ?? '/tmp/poccost';
const CAMS = ['poc_ground', 'poc_meadow', 'poc_aerial', 'poc_forest'];
const camsArg = args.find((a) => a.startsWith('--cams='));
const cams = camsArg ? camsArg.slice(7).split(',') : CAMS;
const offArg = args.find((a) => a.startsWith('--off='));
const off = offArg ? offArg.slice(6) : '';
if (out) fs.mkdirSync(out, { recursive: true });

const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'] });
const rows = [];
for (const cam of cams) {
  const q = `?poc=1&pocCam=${cam}&bench=1&wind=0${off ? '&' + off : ''}`;
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await page.goto(base.replace(/\/$/, '') + '/' + q, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await page.evaluate(() => window.__STRAND.ready);
  await new Promise((r) => setTimeout(r, 20000)); // let streams + sea bake converge
  const s = await page.evaluate(() => window.__STRAND.sampleFrames(6));
  const info = await page.evaluate(() => window.__STRAND.info());
  const g = s.gpuMs || {};
  const total = Object.values(g).reduce((a, b) => a + b, 0);
  const row = {
    cam, fps: +s.fps.toFixed(2), p50: +s.p50.toFixed(2), p95: +s.p95.toFixed(2),
    gpu: +total.toFixed(2), gpuMs: Object.fromEntries(Object.entries(g).map(([k, v]) => [k, +v.toFixed(2)])),
    calls: info.calls, triangles: info.triangles, errs: errs.slice(0, 3)
  };
  rows.push(row);
  if (out && out !== '/tmp/poccost') await page.screenshot({ path: `${out}/${cam}.png` });
  await page.close();
  if (!json) {
    console.log(`${cam.padEnd(12)} fps ${row.fps.toFixed(1).padStart(5)}  p50 ${row.p50.toFixed(1).padStart(6)}  gpu ${row.gpu.toFixed(2).padStart(6)} ms  calls ${String(row.calls).padStart(5)} tris ${String(row.triangles).padStart(9)}`);
    console.log(`  segments: ${JSON.stringify(row.gpuMs)}`);
    if (row.errs.length) console.log(`  console errors: ${JSON.stringify(row.errs)}`);
  }
}
if (json) console.log(JSON.stringify(rows));
await browser.close();
process.exit(0);
