/* serveAndBoot.mjs - serve a dist/ dir on a random port and hand back a booted
 * page, for the probes that need ONE boot and one evaluate.
 * Why (R-F2i/F2j): uniformDump.mjs began as a copy of skirtProbe.mjs and the two
 * then shared 21 identical lines, which structure_check counts as a duplicated
 * block. The boot is the thing worth sharing, so it lives here.
 * Usage: const { page, close } = await serveAndBoot({ dist, url }); */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from '../chrome-flags.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm'
};

function serve(dist) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(dist, rel === '/' ? 'index.html' : rel);
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404); res.end('no'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(buf);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

/** The three flags every probe takes, with that probe's defaults. Shared because
 * the probes started as copies of each other and structure_check counts the copy. */
export function probeArgs(defaults) {
  const argv = process.argv.slice(2);
  const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
  return { cam: arg('cam', defaults.cam), query: arg('query', defaults.query), seed: arg('seed', '7') };
}

/** Where the fresh build sits next to this script on the box. */
export function distHere(importMetaUrl) {
  return path.join(path.dirname(fileURLToPath(importMetaUrl)), 'dist');
}

/** serve() plus the COOP/COEP headers the deployed site sends: without
 * cross-origin isolation the page loses SharedArrayBuffer and its world
 * workers, so a served-dist probe would stream on a different schedule than
 * the deployed URL it is meant to measure (P2f: lod_probe.mjs and
 * scene_dump.mjs both needed this, so it moved here - structure_check counts
 * the copy). Reads the file BEFORE any header: a missing file must answer 404,
 * not throw after writeHead(200) - ERR_HTTP_HEADERS_SENT killed a run once. */
export function serveCoop(dist) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(dist, rel === '/' ? 'index.html' : rel);
    let buf = null;
    try { buf = fs.readFileSync(file); } catch { /* 404 below */ }
    if (!buf) { res.writeHead(404).end('nf'); return; }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin'
    }).end(buf);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

export async function serveAndBoot({ dist, url }) {
  const server = await serve(dist);
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    protocolTimeout: 300_000,
    args: [...chromeArgs('webgl', { angle: 'gl-egl' }), '--enable-unsafe-swiftshader']
  });
  const page = await browser.newPage();
  await page.goto(url.replace('{PORT}', String(server.address().port)), {
    waitUntil: 'domcontentloaded', timeout: 120_000
  });
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 120_000 });
  await page.waitForFunction('window.__STRAND.info().frame > 150', { timeout: 120_000 });
  return { page, close: () => { browser.close(); server.close(); } };
}
