/* realstate.mjs - read the page's own real-mode boot line + pose at a given URL. */
import { launchChrome, closeChrome } from './lib/chrome.mjs';
const URL = process.argv[2] || 'https://strand.example.com/preview/';
const browser = await launchChrome({ gpu: 'webgl', angle: 'gl-egl', uncapped: false, extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(m.text().slice(0, 200)));
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await new Promise((r) => setTimeout(r, 9000));
  const info = await page.evaluate('window.__STRAND ? JSON.stringify(window.__STRAND.info().pose) : "no-api"');
  const real = await page.evaluate('window.__STRAND && window.__STRAND.info().real !== undefined ? JSON.stringify(window.__STRAND.info().real) : "n/a"');
  console.log('STATE', URL, 'pose=' + info, 'real=' + real);
  console.log('REALLOG', JSON.stringify(logs.filter((l) => /\[real\]|\[sotmOak\]|\[packGrove\]/.test(l))));
} finally { await closeChrome(browser); }
process.exit(0);
