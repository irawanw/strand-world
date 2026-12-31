/* packshot.mjs - one plate of ?packview=<kind>/<v> on the 3060 (P2 pack review).
 * Usage: node packshot.mjs <base-url> <out.png> <spec> [extra-query]
 */
import { launchChrome } from './lib/chrome.mjs';
const [base, out, spec, extra = ''] = process.argv.slice(2);
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 300000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 200)); });
  await page.goto(`${base.replace(/\/$/, '')}/?poc=1&bench=1&packview=${spec}&${extra}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 25000));
  const info = await page.evaluate(() => window.__STRAND.info());
  await page.screenshot({ path: out });
  console.log(JSON.stringify({ spec, calls: info.calls, triangles: info.triangles, errs: logs.slice(0, 3) }));
} finally { await browser.close(); }
process.exit(0);
