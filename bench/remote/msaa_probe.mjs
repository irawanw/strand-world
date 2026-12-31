/* msaa_probe.mjs - one WebGPU load: which MSAA sample count / alpha-to-coverage each
 * render pipeline really gets (hooks GPUDevice.createRenderPipeline[Async]), + one shot.
 * Usage: node msaa_probe.mjs <prefix> <full-url> [settle-ms] [extra-ms]
 * Outputs: shots/<prefix>/<prefix>.png; stdout one JSON line {backend, pipes:{count|a2c|label: n}, errs}.
 * Invariants: one Chrome, closed in finally; GPU flags from chrome-flags.mjs; no timing. */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { chromeArgs } from './chrome-flags.mjs';
import { savePng } from './lib/capture.mjs';
const [prefix = 'msaa', url = '', settle = '38000', extra = '10000'] = process.argv.slice(2);
const dir = path.join('shots', prefix); fs.mkdirSync(dir, { recursive: true });
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  protocolTimeout: 120000, args: chromeArgs('webgpu', { extra: ['--ignore-certificate-errors'] }) });
const errs = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 200)));
  await page.evaluateOnNewDocument(() => {
    const rec = (globalThis.__pipes = {});
    const wrap = (name) => {
      const proto = globalThis.GPUDevice.prototype;
      const orig = proto[name];
      proto[name] = function (d) {
        const ms = d.multisample || {};
        const frag = String(d.label || d.vertex?.module?.label || '').slice(0, 40);
        const k = `${ms.count || 1}|a2c=${ms.alphaToCoverageEnabled ? 1 : 0}|fmt=${d.fragment?.targets?.[0]?.format}|${frag}`;
        rec[k] = (rec[k] || 0) + 1;
        return orig.call(this, d);
      };
    };
    if (globalThis.GPUDevice) { wrap('createRenderPipeline'); wrap('createRenderPipelineAsync'); }
  });
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try { await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: Number(settle) }); } catch { /* report anyway */ }
  await new Promise((r) => setTimeout(r, Number(extra)));
  const pipes = await page.evaluate(() => globalThis.__pipes);
  let backend = { actual: 'webgpu' };
  try { backend = await page.evaluate(() => globalThis.window.__STRAND.info().gpuBackend) || backend; } catch { /* none */ }
  await savePng(page, backend, path.join(dir, `${prefix}.png`));
  console.log(JSON.stringify({ prefix, backend, pipes, errCount: errs.length, errs: errs.slice(0, 3) }));
} finally { await browser.close(); }
