/* eslint-disable no-undef -- runs in the PAGE through page.evaluate. */
/* mat_probe.mjs - P3j item 2: does the deployed pack even carry the trail-scan slices?
 * Prints `__HAB.stats().mat` (layers / pack / reason), the head of `uMatTrailScan` and the
 * head of `uMatVar`, for one URL. Read-only, one Chrome, run under the golden lock. */
import puppeteer from 'puppeteer-core';

const url = process.argv[2];
const b = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--no-sandbox']
});
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 720 });
await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 6000));
const out = await p.evaluate(() => {
  const st = window.__HAB ? window.__HAB.stats() : null;
  const uni = window.__STRAND ? window.__STRAND.uniformDump() : [];
  let ts = null;
  let mv = null;
  let slots = null;
  for (const m of uni) {
    if (m.uMatTrailScan) ts = m.uMatTrailScan;
    if (m.uMatVar) mv = m.uMatVar;
    if (m.uTrailSlots) slots = m.uTrailSlots;
  }
  const head = (v, n) => (v ? Array.from(v).slice(0, n) : null);
  return { mat: st ? st.mat : null, slots: slots ? Array.from(slots) : null, ts: head(ts, 16), mv: head(mv, 16) };
});
console.log(JSON.stringify(out));
await b.close();
