/* skirtProbe.mjs - run on the 3060: boot the page once and print what
 * `__STRAND.skirtProbe()` says (R2d, planner 02:35). Nothing is written.
 * Usage: node skirtProbe.mjs [--cam x,z,y,yaw,pitch,hour] [--query '&habitatLab=1'] */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const CAM = arg('cam', '-1828.6,-4033.5,22,0,-0.3,8.40');
const QUERY = arg('query', '');
const SEED = arg('seed', '7');
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm'
};
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(DIST, rel === '/' ? 'index.html' : rel);
  fs.readFile(file, (e, buf) => {
    if (e) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 300_000,
  args: [...chromeArgs('webgl', { angle: 'gl-egl' }), '--enable-unsafe-swiftshader']
});
try {
  const page = await browser.newPage();
  const url = `http://127.0.0.1:${server.address().port}/?seed=${SEED}&cam=${CAM}&quality=high${QUERY}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 300_000 });
  await page.waitForFunction('window.__STRAND.info().frame > 150', { timeout: 120_000 });
  console.log(JSON.stringify(await page.evaluate('window.__STRAND.skirtProbe()'), null, 1));
} finally {
  await browser.close();
  server.close();
}
