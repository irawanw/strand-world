/* scene_dump.mjs - TEMP P2f: serve ./dist with the DEPLOYED site's cross-origin
 * headers (serveCoop - SharedArrayBuffer needs them, else the world workers never
 * stream and the scene holds only templates), boot once, wait for the cells to
 * land, and print `window.__STRAND.sceneDump()`.
 * Usage: node scene_dump.mjs [--query '&tree3d=1'] [--settle 9000] */
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
import { serveCoop, distHere } from './lib/serveAndBoot.mjs';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const QUERY = arg('query', ''), SETTLE = Number(arg('settle', 9000));
const CAM = arg('cam', '-2112.5,-4085.9,171.4,3.07,-0.1075');
const DIST = distHere(import.meta.url);
const server = await serveCoop(DIST);
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  args: [...chromeArgs('webgl', { angle: process.env.ANGLE || 'gl-egl' })] });
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await p.goto(`http://127.0.0.1:${server.address().port}/?seed=7&debug=1&bench=1&cam=${CAM}&quality=high${QUERY}`,
    { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, SETTLE));
  console.log(JSON.stringify(await p.evaluate('window.__STRAND.sceneDump()')));
} finally { await b.close(); server.close(); }
