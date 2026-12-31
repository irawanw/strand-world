/* cloud_cams.mjs - visit review cams of ONE deployed STRAND URL on the 3060 (WebGPU).
 * Purpose: PLAYBOOK_CLOUD_SCREEN gates need __STRAND.info().cloudMs (rolling GPU ms
 *   of the screen/apply/map cloud passes), console errors and plates at the review cams.
 *   One Chrome load, cams revisited by __STRAND.setPose (same as fastshot.mjs).
 * Inputs: <url> [--cams 'name=x,z,y,yaw,pitch,h;...'] [--out dir] [--wait 6000]
 *   [--shots 1] [--fpsMs 2000]. The first cam must already be in <url> (?cam=...).
 * Outputs: <out>/<name>.png per cam (when --shots 1), one JSON line per cam on stdout:
 *   {name, cloudMs, backend, errCount, errors, fps, pending, frame}.
 * Invariants: one Chrome, closed in finally; runs under `flock ~/strand-golden.lock`;
 *   never kills another Chrome; GPU flags only via lib/harness. How to change safely:
 *   additive JSON fields only; keep the first cam booting from the URL like a normal load. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
import { closeChrome } from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import { cloudFlag, waitCloudReady } from './lib/cloudWait.mjs';

const flag = (n, d) => cloudFlag(process.argv.slice(2), n, d);
const url = process.argv[2];
const out = flag('out', 'shots/cloud');
const waitMs = Number(flag('wait', '6000'));
const fpsMs = Number(flag('fpsMs', '2000'));
const shots = flag('shots', '1') !== '0';
const cams = flag('cams', 'c1_up=-1800.5,-4040.6,30,2.963,0.45,8.4')
  .split(';').filter(Boolean).map((s) => {
    const [name, spec] = s.split('=');
    return { name, spec };
  });
const poseOf = (spec) => {
  const [x, z, y, yaw, pitch, h] = spec.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: h / 24 };
};
fs.mkdirSync(out, { recursive: true });
const profile = path.join(os.homedir(), 'strand-bench', 'profile-fastshot');
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 180000,
  userDataDir: profile, args: chromeArgs('webgpu', { uncapped: true, extra: ['--ignore-certificate-errors'] })
});
const errs = [];
const warns = [];
let backend;
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') errs.push(t.slice(0, 300));
    else if (m.type() === 'warn' || /cloudLab|webgpu|validation|WGSL/i.test(t)) warns.push(t.slice(0, 300));
  });
  page.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 300)));
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 90000 });
  backend = await page.evaluate(() => globalThis.window.__STRAND.info().gpuBackend || 'webgpu');
  const waitReady = () => waitCloudReady(page);
  for (let k = 0; k < cams.length; k++) {
    const c = cams[k];
    if (k > 0) {
      await page.evaluate((p) => globalThis.window.__STRAND.setPose(p), poseOf(c.spec));
      await new Promise((r) => setTimeout(r, 1200));
    }
    await waitReady();
    await new Promise((r) => setTimeout(r, waitMs));
    if (shots) await savePng(page, { actual: backend?.actual ?? 'webgpu' }, path.join(out, `${c.name}.png`));
    const fps = fpsMs > 0 ? await page.evaluate(async (ms) => {
      const s = globalThis.window.__STRAND;
      const f0 = s.info().frame, t0 = performance.now();
      await new Promise((r) => setTimeout(r, ms));
      return +((s.info().frame - f0) * 1000 / (performance.now() - t0)).toFixed(1);
    }, fpsMs) : null;
    const i = await page.evaluate(() => {
      const x = globalThis.window.__STRAND.info();
      return {
        cloudMs: x.cloudMs, pending: x.pending ?? 0, frame: x.frame,
        cam: [x.camX, x.camY, x.camZ].map((v) => +Number(v).toFixed(1))
      };
    });
    console.log(JSON.stringify({
      name: c.name, ...i, fps, backend, errCount: errs.length, errors: errs.slice(0, 8), warns: warns.slice(0, 12)
    }));
  }
} finally {
  await closeChrome(browser);
}
