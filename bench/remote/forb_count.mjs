/* eslint-disable no-undef -- the arrow handed to p.evaluate() runs in the PAGE, where
 * window exists; the Node half of this file (puppeteer, argv) is still linted normally. */
/* forb_count.mjs - how many plants the BAKE put in the plot, per arm, no pixels.
 * Purpose: when a plate loses its flowers the first question is whether the CPU bake
 * dropped them or a shader hid them. `__HAB.stats()` answers that in one call, so a
 * look complaint about missing plants becomes a number per URL instead of a guess.
 * Inputs: URLs as argv, on the deployed page, run on the 3060 box.
 * Outputs: one JSON line per URL: forb cells/plants/species, calls, cpuMs.
 * Invariants: read-only; `__HAB` exists only while a lab plot or a trail arm is up,
 * which is exactly the arms this probe is for, so a plain play URL prints null.
 * How to change safely: keep it read-only; add fields from `stats()`, not new page hooks. */
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  args: [...chromeArgs('webgl', { angle: process.env.ANGLE || 'gl-egl' })] });
try {
  for (const u of process.argv.slice(2)) {
    const p = await b.newPage();
    await p.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
    await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await p.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 60000 });
    await new Promise((r) => setTimeout(r, 6000));
    const d = await p.evaluate(() => {
      const s = window.__HAB?.stats?.() ?? null;
      return s ? { forbs: s.forbs, forbDrawn: s.forbDrawn, trail: s.trail, grass: s.grass, calls: s.calls } : null;
    });
    console.log(JSON.stringify({ d, u: u.slice(-46) }));
    await p.close();
  }
} finally { await b.close(); }
