/* q_probe.mjs - throwaway: does --query reach the page and the parsed config?
 * Opens the worm cam with a query, prints location.search and the grass census.
 * Run on the 3060: node q_probe.mjs --query '&gNearD=1' */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const QUERY = arg('query', '');
const ROWS = arg('rows', '0.45:0.2');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.wasm': 'application/wasm', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const f = path.join('dist', decodeURIComponent(req.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); res.end(b); } });
});
await new Promise((r) => server.listen(0, r));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 300_000, args: [...chromeArgs('webgl', { angle: 'gl-egl' }), '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
// capture every compiled fragment source that mentions the shell, before the app boots
await page.evaluateOnNewDocument(`
  window.__shells = [];
  const proto = WebGL2RenderingContext.prototype;
  const orig = proto.shaderSource;
  proto.shaderSource = function (s, src) {
    if (String(src).includes('groundShell')) window.__shells.push(String(src));
    return orig.call(this, s, src);
  };
`);
await page.setViewport({ width: 1280, height: 720 });
await page.goto(`http://127.0.0.1:${server.address().port}/?seed=7&cam=-1861.5,-4315.0,63.5,1.3400,-0.3000,8.40&quality=high${QUERY}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 300_000 });
await page.waitForFunction('window.__STRAND.info().frame > 150', { timeout: 120_000 });
const r = await page.evaluate(`(async () => {
  const url = await window.__STRAND.captureFrame();
  const img = new Image();
  await new Promise((res) => { img.onload = res; img.src = url; });
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const [ry, rh] = ${JSON.stringify(ROWS)}.split(':').map(Number);
  const d = g.getImageData(0, Math.floor(img.height * ry), img.width, Math.floor(img.height * rh)).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
  return { search: location.search, blades: window.__STRAND.info().grass.blades, meanBottom: s / (d.length / 4 * 3), shells: (window.__shells || []).map(src => ({ defs: (src.match(/#define G_[A-Z]+/g) || []).join(','), hasTone: src.includes('uShellTone'), defPos: src.indexOf('void groundShell'), callPos: src.indexOf('groundShell(gi'), len: src.length })) };
})()`);
console.log(JSON.stringify(r));
await browser.close();
server.close();
