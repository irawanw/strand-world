/* rshot.mjs — one /preview review plate on the 3060 (planner R1–R4 redirect).
 * Usage: node rshot.mjs <out.png> <query> [settle-ms] [pose-json]
 *   query: full query string after '?'  (e.g. "oak=sotm&packreview=pack&wind=0")
 *   pose-json: optional Pose passed to __STRAND.setPose after load, e.g.
 *     '{"x":-1828,"z":-4004,"yaw":0,"pitch":0.3,"timeOfDay":0.45,"eyeM":2}'
 *     (omit y: setPose derives eye height from the ground at x,z).
 * Waits for the async [packreview] build log, settles, screenshots, prints review logs.
 */
import { launchChrome } from './lib/chrome.mjs';
const [out, query = '', settle = '6000', poseJson = '', probe = ''] = process.argv.slice(2);
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'], protocolTimeout: 900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  const logs = [];
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || t.includes('[packreview]') || t.includes('[sotmOak]') || t.includes('Shader Error')) {
      logs.push(t.slice(0, 600));
    }
  });
  page.on('pageerror', (e) => logs.push('PAGEERROR ' + String(e).slice(0, 400)));
  await page.evaluateOnNewDocument(() => {
    globalThis.window.__REVIEW_READY = false;
    const orig = globalThis.console.info;
    console.info = function (...a) {
      if (String(a[0]).includes('[packreview]')) globalThis.window.__REVIEW_READY = true;
      return orig.apply(this, a);
    };
  });
  await page.goto(`https://strand.example.com/preview/?${query}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('globalThis.window.__REVIEW_READY === true', { timeout: 180000 });
  if (poseJson) await page.evaluate((p) => globalThis.window.__STRAND.setPose(JSON.parse(p)), poseJson);
  await new Promise((r) => setTimeout(r, Number(settle)));
  await page.screenshot({ path: out });
  let probeInfo = null;
  if (probe === '1') probeInfo = await page.evaluate(() => {
    const r = globalThis.window.__PACKREVIEW;
    if (!r) return 'no __PACKREVIEW';
    return {
      wVisible: r.wood.visible, lVisible: r.leaves.visible,
      wGroup: !!r.wood.parent, lGroup: !!r.leaves.parent,
      wVerts: r.woodVerts, leafCount: r.leafCount,
      leafInst: r.leafGeos[0].instanceCount ?? null,
      leafAttrs: Object.keys(r.leafGeos[0].attributes),
      woodAttrs: Object.keys(r.woodGeo.attributes),
      missWood: r.missWood, missLeaf: r.missLeaf,
      frustumCulled: r.wood.frustumCulled
    };
  });
  console.log(JSON.stringify({ query, pose: poseJson, logs: logs.slice(0, 14), probeInfo }));
} finally { await browser.close(); }
process.exit(0);
