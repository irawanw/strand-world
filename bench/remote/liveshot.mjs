/* liveshot.mjs — one plain /preview plate on the 3060 (no packreview wait).
 * Usage: node liveshot.mjs <out.png> <query> [settle-ms]
 */
import { launchChrome } from './lib/chrome.mjs';
const [out, query = '', settle = '8000'] = process.argv.slice(2);
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(`https://strand.example.com/preview/?${query}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('globalThis.window.__STRAND && !document.getElementById("loader")', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, Number(settle)));
  await page.screenshot({ path: out });
  const info = await page.evaluate(() => globalThis.window.__STRAND.info());
  console.log(JSON.stringify({ query, calls: info.calls, tri: info.triangles }));
} finally { await browser.close(); }
process.exit(0);
