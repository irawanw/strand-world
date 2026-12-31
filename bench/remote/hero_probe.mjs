/* hero_probe.mjs (TB1, box-side) - prove the hero pair actually BUILDS: boot the
 * staged dist with <url>, then print the console lines that mention hero, every
 * console/page ERROR (a HERO shader that fails to compile shows up as a GLSL
 * error + a failed program), the failed-program roll-up, draw calls/triangles
 * and the drawn ground heights under the hero slot.
 * Run ONLY on the 3060 (driver: tools/tb1_hero_probe.mjs). One Chrome, closed
 * at exit; never kills anyone else's Chrome. */
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
import { serveCoop } from './lib/serveAndBoot.mjs';

const DIST = path.resolve(process.cwd(), 'dist');
const url0 = process.argv[2] ?? '/?seed=7&debug=1&real=1&hero=1';
// PTS: JSON list of [x,z] - printed as drawn heights (camera/prop placement).
const PTS = process.env.PTS ? JSON.parse(process.env.PTS) : [[-1852, -4028]];
const server = await serveCoop(DIST);
const b = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 300_000,
  args: [...chromeArgs('webgl', { angle: 'gl-egl' })]
});
const page = await b.newPage();
await page.setViewport({ width: 1280, height: 720 });
const lines = [];
const errs = [];
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error') errs.push(t.slice(0, 240));
  else if (/hero/i.test(t)) lines.push(t.slice(0, 240));
});
page.on('pageerror', (e) => errs.push(`pageerror ${String(e).slice(0, 240)}`));
try {
  await page.goto(`http://127.0.0.1:${server.address().port}${url0}`,
    { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 120_000 });
  await page.waitForFunction('window.__STRAND.info().frame > 150', { timeout: 120_000 });
  const out = await page.evaluate((pts) => {
    // globalThis, not window: this callback is linted as node (no-undef) and
    // runs in the page, where globalThis === window.
    const S = globalThis.__STRAND;
    const i = S.info();
    return {
      calls: i.calls, tris: i.triangles,
      programs: S.glPrograms(),
      heroRows: S.sceneDump().filter((r) => JSON.stringify(r).includes('hero')).slice(0, 6),
      ground: pts.map(([x, z]) => [x, z, +S.heightAt(x, z).toFixed(1)])
    };
  }, PTS);
  console.log(`HEROPROBE ${JSON.stringify({ lines, errs: errs.slice(0, 8), out }).slice(0, 2600)}`);
} finally {
  await b.close();
  server.close();
}
