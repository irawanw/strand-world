/* heroimp_cost.mjs - price ONE impostor draw (and the hero mesh) in a single boot.
 *
 * Purpose: the page-level A/B (heroImp=0 vs 1) reloads the page, so it also changes
 * load, streaming and the sea passes; a shared 3060 then reads 9 fps in one arm and
 * 22 in the other for reasons that have nothing to do with the draw. This toggles the
 * very same objects on one live page and reads __STRAND.sampleFrames each way.
 * Inputs: the URL (must carry `impDbg=1`, `real=1` and a camera), optional pose from
 * the URL. Output: one JSON line: per arm the fps and the GPU ms map.
 * Invariants: identical page, camera and time of day across arms; the toggle only
 * flips `visible`, never a material or a query.
 * How to change safely: keep each arm separated by a settle wait; sampleFrames owns
 * the timing protocol.
 */
import { launchChrome } from './lib/chrome.mjs';

const URL = process.argv[2] ?? 'https://strand.example.com/preview/?real=1&heroImp=1&impDbg=1';
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
const arms = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  page.on('pageerror', (e) => console.error('PAGEERROR', String(e).slice(0, 200)));
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 180000 });
  await page.waitForFunction('!!window.__IMP', { timeout: 180000 });
  await new Promise((r) => setTimeout(r, 20000)); // settle streaming + the sea passes
  const set = (imp, mesh) => page.evaluate(([i, m]) => {
    globalThis.__IMP.visible = i;
    for (const o of globalThis.__HERO_MESHES) o.visible = m;
  }, [imp, mesh]);
  const sample = async (name) => {
    await new Promise((r) => setTimeout(r, 2500));
    const s = await page.evaluate(() => globalThis.__STRAND.sampleFrames(3));
    arms.push({ name, fps: +(s.fps ?? 0).toFixed(2), gpu: s.gpuMs ?? {} });
  };
  // Alternating arms in one boot: A/B/A/B, so drift shows up as a mismatch.
  for (const round of [1, 2]) {
    await set(true, false); await sample(`impostor_${round}`);
    await set(false, true); await sample(`mesh_${round}`);
    await set(false, false); await sample(`none_${round}`);
  }
  await set(true, true); await sample('both');
} finally { await browser.close(); }
console.log('IMPCOST', JSON.stringify(arms));
process.exit(0);
