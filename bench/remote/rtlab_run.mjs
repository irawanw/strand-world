/* rtlab_run.mjs - puppeteer runner on the 3060 for the rtlab page (playbook §4.5).
 * Loads the served rtlab build with a query, waits for window.__RT.done, saves JSON,
 * screenshots the canvas, prints one line. Chrome always closed. One arm per invocation.
 * Usage: node rtlab_run.mjs <out.json> <out.png> "<query string after ?>"
 */
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { launchChrome } from './lib/chrome.mjs';
import { startStaticServer } from './lib/staticServer.mjs';

const [, , outJson, outPng, query = ''] = process.argv;
const server = await startStaticServer({ root: './dist-rtlab' });
const URL = `${server.url}/rtlab.html?${query}`;
const browser = await launchChrome({ gpu: 'webgpu', uncapped: true, extra: ['--ignore-certificate-errors', '--force-device-scale-factor=1'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 300)}`));
  page.on('pageerror', (e) => logs.push('pageerror: ' + String(e).slice(0, 300)));
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__RT && window.__RT.done === true', { timeout: 180000 });
  const res = await page.evaluate('JSON.parse(JSON.stringify(window.__RT))');
  fs.writeFileSync(outJson, JSON.stringify({ ...res, logs: logs.filter((l) => !l.startsWith('info:')) }, null, 2));
  if (outPng && res.plate) {
    // Headless WebGPU canvas screenshots are empty under --disable-vulkan-surface;
    // the plate comes from the trace texture readback (base64 RGBA8).
    const png = new PNG({ width: res.w, height: res.h });
    png.data = Buffer.from(res.plate, 'base64');
    fs.writeFileSync(outPng, PNG.sync.write(png));
  }
  console.log('RTLAB', JSON.stringify({
    error: res.error ?? null, n: res.N, s: res.S, nodes: res.nodeCount, buildMs: res.buildMs,
    traceMs: res.gpu?.trace, blitMs: res.gpu?.blit, raysPerS: res.raysPerS, fps: res.fps, mem: res.mem
  }));
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
