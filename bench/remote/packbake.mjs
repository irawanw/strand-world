/* packbake.mjs - run the offline pack bake on the 3060 and pull the files back.
 *
 * Purpose: the page builds the packs on the borrowed GPU and exposes data URLs on
 *   window.__PACK_BAKE; this harness waits for completion and writes them to an out dir, which is
 *   then rsynced into the repo's gitignored public/packs/. Runs under ~/strand-golden.lock.
 * Usage: node packbake.mjs <base-url> <out-dir> [--kind=oak]
 */
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome } from './lib/chrome.mjs';

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith('--')) ?? 'https://strand.example.com/preview/';
const out = args.find((a) => a.startsWith('/')) ?? '/tmp/packout';
const kind = (args.find((a) => a.startsWith('--kind=')) ?? '--kind=oak').slice(7);
fs.mkdirSync(out, { recursive: true });

const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600 });
  const logs = [];
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 300)}`));
  await page.goto(base.replace(/\/$/, '') + `/?bakepack=${kind}&bench=1`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await page.waitForFunction('!!window.__PACK_BAKE', { timeout: 120000 });
  // The bake is async (one variant at a time); poll only the small status flags, not the big files.
  const status = await page.evaluate(async () => {
    const t0 = performance.now();
    while (performance.now() - t0 < 800000) {
      const r = window.__PACK_BAKE;
      if (r && (r.done || r.error)) return { done: r.done, error: r.error, names: Object.keys(r.files) };
      await new Promise((done) => setTimeout(done, 500));
    }
    return { done: false, error: 'bake timed out in page', names: [] };
  });
  if (status.error) throw new Error(status.error);
  if (!status.done) throw new Error('bake never completed');
  // Pull each data URL in its own CDP call so no single message is huge.
  let total = 0;
  for (const name of status.names) {
    const url = await page.evaluate((n) => window.__PACK_BAKE.files[n], name);
    const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    fs.writeFileSync(path.join(out, name), bytes);
    total += bytes.length;
    console.log(`  ${name}: ${(bytes.length / 1048576).toFixed(2)} MB`);
  }
  fs.writeFileSync(path.join(out, 'bake-report.json'), JSON.stringify({
    files: status.names, bytes: total
  }, null, 2));
  console.log(JSON.stringify({ ok: true, files: status.names, bytes: total }));
  const errs = logs.filter((l) => l.startsWith('error'));
  if (errs.length) console.log('console errors:', errs.slice(0, 5));
  console.log('probe:', logs.filter((l) => l.includes('bakeprobe')).slice(0, 30));
} finally {
  await browser.close();
}
process.exit(0);
