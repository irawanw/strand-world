/* cloud_frametimes.mjs - per-frame dt of ONE deployed URL after a settle (3060, WebGPU).
 * Purpose: the cloud work's stall gate - a mean fps hides one 45 ms trace every second,
 *   a per-frame list does not. Written by the planner 12-21 for PLAYBOOK_CLOUD_SCREEN.
 * Inputs: <url> [seconds=45] [settleMs=40000]. Outputs: one JSON line: frames, fps, p50, p99,
 *   max, over50 (frames > 50 ms), spikeAt (first 12 as frameIndex:ms).
 * Invariants: one Chrome, closed in finally; flags only via lib/harness (chrome-flags.mjs);
 *   run under `flock ~/strand-golden.lock`. How to change safely: add fields, never a 2nd load. */
/* global requestAnimationFrame -- runs inside page.evaluate (browser) */
import { closeChrome, launchChrome } from './lib/harness.mjs';
const [url, secs = '45', settle = '40000'] = process.argv.slice(2);
const browser = await launchChrome({ gpu: 'webgpu' });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(url, { timeout: 90000 });
  await new Promise((r) => setTimeout(r, Number(settle)));
  const out = await page.evaluate((ms) => new Promise((res) => {
    const dts = []; let last = performance.now(); const t0 = last;
    const f = (t) => { dts.push(t - last); last = t; if (t - t0 < ms) requestAnimationFrame(f); else res(dts); };
    requestAnimationFrame(f);
  }), Number(secs) * 1000);
  const s = [...out].sort((a, b) => a - b), n = s.length;
  const spikes = out.map((d, i) => [i, d]).filter(([, d]) => d > 50);
  console.log(JSON.stringify({ url, frames: n, fps: +(n / Number(secs)).toFixed(1), p50: +s[n >> 1].toFixed(1),
    p99: +s[Math.floor(n * 0.99)].toFixed(1), max: +s[n - 1].toFixed(0), over50: spikes.length,
    spikeAt: spikes.slice(0, 12).map(([i, d]) => `${i}:${d.toFixed(0)}`) }));
} finally { await closeChrome(browser); }
