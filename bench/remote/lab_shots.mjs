/* lab_shots.mjs - runs on the 3060: opens lab.html and shoots every fixed view.
 * Inputs: argv[2] = output directory, argv[3] = extra URL query (e.g. "seed=0.8").
 * Outputs: <out>/<view>.png, 800x800, plus a printed program/console-error report; a
 *   program that failed to LINK exits non-zero (docs/TUNING.md TOOL TRAP 3: a shader
 *   ANGLE rejects draws nothing and says nothing, so an invisible plant photographs
 *   as a bare ground plate). The lab's cameras are measured from the plant, so there
 *   is nothing to aim. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeChrome, launchChrome, startStaticServer } from './lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
const extra = process.argv[3] ? `&${process.argv[3]}` : '';
fs.mkdirSync(out, { recursive: true });
const site = await startStaticServer({ root: path.join(here, 'dist-lab') });
const browser = await launchChrome();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
await page.setViewport({ width: 800, height: 800 });
await page.goto(`${site.url}lab.html?shot=800${extra}`);
await page.waitForFunction('window.__LAB && window.__LAB.ready', { timeout: 30000 });
const views = await page.evaluate(() => globalThis.window.__LAB.views);
for (const v of views) {
  await page.evaluate((n) => globalThis.window.__LAB.setView(n), v);
  await new Promise((r) => setTimeout(r, 400));
  fs.writeFileSync(path.join(out, `${v}.png`), await page.screenshot({ type: 'png' }));
  console.log('shot', v);
}
/* Every program the studio linked, asked AFTER the views so lazily built materials
 * are in the list too. A failed LINK means that material drew nothing. */
const progs = await page.evaluate(() =>
  globalThis.window.__LAB.programs
    ? globalThis.window.__LAB.programs()
    : { total: -1, failed: 0, failedNames: [] });
console.log(`programs ${progs.total}, link-failed ${progs.failed}${progs.failed ? ': ' + progs.failedNames.join(' ') : ''}`);
await closeChrome(browser);
await site.close();
if (errors.length) { console.log('PAGE ERRORS\n' + errors.slice(0, 6).join('\n')); process.exitCode = 1; }
if (progs.failed > 0) { console.log('LAB FAIL: a shader program did not link - every plate is void'); process.exitCode = 1; }
console.log(`console errors ${errors.length}`);
