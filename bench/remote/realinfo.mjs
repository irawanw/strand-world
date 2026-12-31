/* realinfo.mjs — one-shot renderer.info + plant counts at the shipped real spawn, on the 3060. */
import { launchChrome } from './lib/chrome.mjs';
const browser = await launchChrome({ gpu:'webgl', extra:['--ignore-certificate-errors'], protocolTimeout:900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({width:1600,height:900});
  await page.goto('https://strand.example.com/preview/?real=1&pocCam=poc_real&bench=1',{waitUntil:'load',timeout:120000});
  await new Promise(r=>setTimeout(r,12000));
  const d = await page.evaluate(() => ({ info: globalThis.__STRAND.info?.(), dump: globalThis.__STRAND.forbDump?.()?.slice?.(0,3) }));
  console.log('INFO',JSON.stringify(d));
} finally { await browser.close(); }
process.exit(0);
