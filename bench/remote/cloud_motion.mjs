/* cloud_motion.mjs - c6_flythru: hold a key for N seconds on the 3060 and capture
 *   plates at 1 s, 2 s, 3 s WHILE the key is still held (ghosting/smear check).
 * Purpose: PLAYBOOK_CLOUD_SCREEN C3/C5 motion gate - temporal cloud reuse must not
 *   leave trails at cloud edges when flying through the deck.
 * Inputs: <url> (start cam already in the URL, e.g. c4_in), [--out dir] [--name c6]
 *   [--key KeyW] [--times 1000,2000,3000] [--settle 8000]. One Chrome load.
 * Outputs: <out>/<name>_<ms>.png per capture, one JSON line: name, cloudMs, backend,
 *   errCount, errors, frames, cam.
 * Invariants: uses openCloudSession (same launch flags as spruce_probe/cloud_cams);
 *   key is released in finally; never kills another Chrome. How to change safely:
 *   additive JSON fields; capture times are milliseconds after key down. */
import fs from 'node:fs';
import path from 'node:path';
import { openCloudSession } from './lib/cloudSession.mjs';
import { closeChrome } from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import { cloudFlag } from './lib/cloudWait.mjs';

const flag = (n, d) => cloudFlag(process.argv.slice(2), n, d);
const url = process.argv[2];
const out = flag('out', 'shots/cloud');
const name = flag('name', 'c6');
const key = flag('key', 'KeyW');
const times = flag('times', '1000,2000,3000').split(',').map(Number);
const settle = Number(flag('settle', '7000'));
fs.mkdirSync(out, { recursive: true });
const { browser, page, errs, backend } = await openCloudSession(url);
try {
  await new Promise((r) => setTimeout(r, settle));
  await page.mouse.click(800, 450);
  await page.keyboard.down(key);
  const t0 = Date.now();
  for (const ms of times) {
    const wait = ms - (Date.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    await savePng(page, { actual: backend }, path.join(out, `${name}_${ms}.png`));
  }
  await page.keyboard.up(key);
  const i = await page.evaluate(() => {
    const x = globalThis.window.__STRAND.info();
    return {
      cloudMs: x.cloudMs, frame: x.frame,
      cam: [x.camX, x.camY, x.camZ].map((v) => +Number(v).toFixed(1))
    };
  });
  console.log(JSON.stringify({ name, ...i, backend, errCount: errs.length, errors: errs.slice(0, 5) }));
} finally {
  await closeChrome(browser);
}
