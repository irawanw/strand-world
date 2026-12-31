/* boot.mjs - the shared page boot for the box-side probes: launch Chrome
 * (default ANGLE), collect console lines/errors, wait for the loader to go
 * and frame > 120, then settle. One copy for clump_atlas_probe and
 * cp29a_probe (structure rules). Runs ONLY on the 3060 box. */
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';

export async function launchChrome() {
  return puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    protocolTimeout: 300_000,
    args: [...chromeArgs('webgl', { angle: process.env.ANGLE || 'gl-egl' })]
  });
}

/** New page at <url>, 1600x900, collecting console lines matching <watch>. */
export async function bootPage(browser, url, watch) {
  const page = await browser.newPage();
  const lines = [];
  let errors = 0;
  const errLines = [];
  page.on('console', (m) => {
    const t = m.text();
    for (const w of watch) {
      if (t.includes(w)) lines.push(t.slice(0, 300));
    }
    if (m.type() === 'error') {
      errors++;
      if (errLines.length < 8) errLines.push(t.slice(0, 300));
    }
  });
  page.on('pageerror', (e) => {
    errors++;
    if (errLines.length < 8) errLines.push('pageerror ' + String(e).slice(0, 300));
  });
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 90_000 });
  await page.waitForFunction('window.__STRAND.info().frame > 120', { timeout: 90_000 });
  await new Promise((r) => setTimeout(r, 2500));
  return { page, lines, errors, errLines };
}
