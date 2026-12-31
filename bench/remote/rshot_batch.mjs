/* rshot_batch.mjs — several /preview review plates in one browser (3060, planner R1–R4).
 * Usage: node rshot_batch.mjs '<json-array>'  where each entry is
 *   { out: '/var/tmp/strand/x.png', query: 'oak=sotm&packreview=pack', pose: {x,z,yaw,pitch,timeOfDay,eyeM} }
 * Waits for the async pack build on each page, settles, screenshots, prints per-plate logs.
 */
import fs from 'node:fs';
import { launchChrome } from './lib/chrome.mjs';
const specs = JSON.parse(process.argv[2] ?? '[]');
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
const results = [];
try {
  for (const s of specs) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 900 });
    const logs = [];
    page.on('console', (m) => {
      const t = m.text();
      if (m.type() === 'error' || t.includes('[packreview]') || t.includes('[imprung]') || t.includes('[isolate]') || t.includes('[sotmOak]') || t.includes('Shader Error')) logs.push(t.slice(0, 500));
    });
    page.on('pageerror', (e) => logs.push('PAGEERROR ' + String(e).slice(0, 300)));
    await page.evaluateOnNewDocument(() => {
      globalThis.window.__RB_READY = false;
      const orig = globalThis.console.info;
      globalThis.console.info = function (...a) {
        if (String(a[0]).includes('[packreview]') || String(a[0]).includes('[sotmOak]')) globalThis.window.__RB_READY = true;
        return orig.apply(this, a);
      };
    });
    try {
      await page.goto(`https://strand.example.com/preview/?${s.query}`, { waitUntil: 'load', timeout: 120000 });
      await page.waitForFunction('globalThis.window.__RB_READY === true', { timeout: 180000 });
      if (s.pose) await page.evaluate((p) => globalThis.window.__STRAND.setPose(p), s.pose);
      await new Promise((r) => setTimeout(r, s.settle ?? 5000));
      await page.screenshot({ path: s.out });
      results.push({ out: s.out, ok: true, logs: logs.filter((l) => l.includes('[packreview]') || l.includes('[isolate]') || l.includes('[imprung]') || l.includes('Shader Error')).slice(0, 5) });
    } catch (e) {
      results.push({ out: s.out, ok: false, err: String(e).slice(0, 300), logs: logs.slice(0, 5) });
    }
    await page.close();
  }
} finally { await browser.close(); }
fs.writeFileSync('/var/tmp/strand/rshot_batch_result.json', JSON.stringify(results, null, 1));
console.log(JSON.stringify(results.map((r) => ({ out: r.out, ok: r.ok, err: r.err, log: r.logs?.[0] }))));
process.exit(0);
