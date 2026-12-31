/* packbakeshot.mjs - wait for ?bakepack=oak&packview=1 to finish, then screenshot the stage.
 * Usage: node packbakeshot.mjs <base-url> <out.png>
 */
import { launchChrome } from './lib/chrome.mjs';
const [base, out, kind = 'oak', extra = ''] = process.argv.slice(2);
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  const logs = [];
  page.on('console', (m) => { if (m.text().includes('[packview]')) logs.push(m.text()); });
  await page.goto(`${base.replace(/\/$/, '')}/?bakepack=${kind}&bench=1&wind=0&${extra}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__PACK_BAKE', { timeout: 120000 });
  await page.evaluate(async () => {
    const t0 = performance.now();
    while (performance.now() - t0 < 800000) {
      const r = window.__PACK_BAKE;
      if (r && (r.done || r.error)) return;
      await new Promise((d) => setTimeout(d, 500));
    }
  });
  const status = await page.evaluate(() => ({ done: window.__PACK_BAKE.done, error: window.__PACK_BAKE.error, sizes: window.__PACK_BAKE.sizes }));
  if (status.error) throw new Error(status.error);
  await new Promise((r) => setTimeout(r, 4000)); // let the stage render
  await page.screenshot({ path: out });
  console.log(JSON.stringify({ status, logs }));
} finally { await browser.close(); }
process.exit(0);
