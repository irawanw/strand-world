/* cloudSession.mjs - shared still/motion cloud probe browser session on the 3060.
 * Purpose: cloud_motion.mjs and cloud_flicker.mjs need the exact same uncapped
 *   WebGPU Chrome launch, console error capture and stream-convergence wait, so
 *   the harness boilerplate lives once here instead of being copied.
 * Inputs: <url with cam>. Outputs: { browser, page, errs, backend } once the
 *   loader is gone and the cloud streams have converged.
 * Invariants: the caller closes `browser` in finally via closeChrome; one Chrome
 *   at a time under flock ~/strand-golden.lock. How to change safely: keep the
 *   launch flags identical to cloud_cams.mjs / spruce_probe.mjs. */
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from '../chrome-flags.mjs';
import { waitCloudReady } from './cloudWait.mjs';

export async function openCloudSession(url) {
  const profile = path.join(os.homedir(), 'strand-bench', 'profile-fastshot');
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 180000,
    userDataDir: profile,
    args: chromeArgs('webgpu', { uncapped: true, extra: ['--ignore-certificate-errors'] })
  });
  const errs = [];
  try {
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 300)));
    await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 90000 });
    const backend = await page.evaluate(() => globalThis.window.__STRAND.info().gpuBackend?.actual ?? 'webgpu');
    await waitCloudReady(page);
    return { browser, page, errs, backend };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
