/* grove_probe.mjs - one-shot: console + scene census for the spawn-visible pack grove. */
import { launchChrome, closeChrome } from './lib/chrome.mjs';

const URL = process.argv[2] || 'https://strand.example.com/preview/?real=1&pocCam=poc_real&bench=1';
const browser = await launchChrome({ gpu: 'webgl', angle: 'gl-egl', uncapped: true, extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 200)}`));
  page.on('pageerror', (e) => logs.push(`PAGEERROR: ${String(e).slice(0, 200)}`));
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await new Promise((r) => setTimeout(r, 14000));
  const scene = await page.evaluate('window.__STRAND.sceneDump ? JSON.stringify(window.__STRAND.sceneDump()) : ""');
  const d = { scene: String(scene).slice(0, 4000) };
  console.log('GROVE', JSON.stringify(d));
  console.log('LOGS', JSON.stringify(logs.filter((l) => /grove|pack|impost|error|warn|HTTP/i.test(l)).slice(0, 40)));
} finally {
  await closeChrome(browser);
}
process.exit(0);
