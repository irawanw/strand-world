// scaleProbe.mjs - OAK4 Step A: (1) WEBGL_multi_draw / BatchedMesh capability on the 3060 and
// current draw-call count; (2) per-kind GPU cost table via the game's existing A/B switches.
// Runs on the 3060 against the PUBLIC /preview URL. Usage:
//   node scaleProbe.mjs <base> --multidraw
//   node scaleProbe.mjs <base> --kindcost [--json]
import { launchChrome } from './lib/chrome.mjs';
const args = process.argv.slice(2);
const json = args.includes('--json');
const base = args.find((a) => !a.startsWith('--')) ?? 'https://strand.example.com/preview/';
const mode = args.includes('--kindcost') ? 'kindcost' : 'multidraw';
const browser = await launchChrome({ gpu: 'webgl', extra: ['--ignore-certificate-errors'] });
const CAM = 'cam=-1813,-3994,19,0.6435,0.15,8.4'; // 25 m from the oak

if (mode === 'multidraw') {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(base + '?bench=1&oak=sotm&' + CAM, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 20000));
  const r = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
    const ext = gl ? gl.getExtension('WEBGL_multi_draw') : null;
    const info = gl ? { vendor: gl.getParameter(gl.VENDOR), renderer: gl.getParameter(gl.RENDERER),
      version: gl.getParameter(gl.VERSION), webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext } : null;
    const stats = window.__STRAND.info ? window.__STRAND.info() : null;
    return { multiDraw: !!ext, ext: ext ? Object.keys(ext) : [], gl: info,
      calls: stats?.calls ?? null, triangles: stats?.triangles ?? null };
  });
  console.log('WEBGL_multi_draw', r.multiDraw ? 'YES' : 'NO', r.ext.join(','));
  console.log('GL', JSON.stringify(r.gl));
  console.log('draw calls', r.calls, '| triangles', r.triangles);
  console.log('BatchedMesh: three r186 exposes THREE.BatchedMesh (verify in bundle); BatchedMesh uses WEBGL_multi_draw when available');
  await page.close();
} else {
  // Per-kind cost via the existing A/B switches. Each pair: base (all kinds) vs one kind off.
  const pairs = [
    { kind: 'oak', on: 'oak=sotm', off: 'oak=0' },
    { kind: 'near-grass', on: '', off: 'near=0' },
    { kind: 'forbs', on: '', off: 'dan=0' }
  ];
  const run = async (q) => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 900 });
    await page.goto(base + '?bench=1&' + CAM + '&' + q, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction('!!window.__STRAND', { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 12000));
    const s = await page.evaluate(() => window.__STRAND.sampleFrames(4));
    await page.close();
    const g = s.gpuMs || {};
    return { gpu: Object.values(g).reduce((a, b) => a + b, 0), main: g['r:main'] ?? g.main ?? 0, fps: s.fps };
  };
  const rows = [];
  for (const p of pairs) {
    const on = await run(p.on), off = await run(p.off);
    rows.push({ kind: p.kind, on: +on.gpu.toFixed(2), off: +off.gpu.toFixed(2), ms: +(on.gpu - off.gpu).toFixed(2),
      mainOn: +on.main.toFixed(2), mainOff: +off.main.toFixed(2), fpsOn: +on.fps.toFixed(1), fpsOff: +off.fps.toFixed(1) });
  }
  if (json) console.log(JSON.stringify(rows));
  else { console.log('kind | gpu-on | gpu-off | kind-ms | main-on | main-off | fps-on | fps-off');
    for (const r of rows) console.log(`${r.kind} | ${r.on} | ${r.off} | ${r.ms} | ${r.mainOn} | ${r.mainOff} | ${r.fpsOn} | ${r.fpsOff}`); }
}
await browser.close();
process.exit(0);
