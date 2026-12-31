/* probe_scene.mjs - throwaway diagnostic: for one pose, print the drawn terrain
 * partition (level, XZ corner, size, morph, GPU height range) relative to the
 * camera, so a stray or missing surface in a screenshot traces to a node.
 * Run: node tools/probe_scene.mjs [pose] [seed]   (needs `npm run build`). */
import { startLocalProbe, openStrandPage, settle } from './lib/localChrome.mjs';

const POSE = process.argv[2] ?? 'fly_level';
const SEED = process.argv[3] ?? '7';

const { server, browser } = await startLocalProbe();
try {
  const { page } = await openStrandPage(browser, {
    url: server.url,
    query: `seed=${SEED}&pose=${POSE}&quality=low`,
    viewport: { width: 1280, height: 720 },
    consoleLevels: ['error'],
    onError: (type, message) => console.error(type, message)
  });
  await settle(page, { timeout: 120000 });
  const info = await page.evaluate('window.__STRAND.info()');
  const cam = [info.camX, info.camY, info.camZ];
  console.log(
    `pose=${POSE} seed=${SEED} cam=[${cam.map((v) => v?.toFixed?.(1) ?? v)}] ` +
      `calls=${info.calls} tris=${info.triangles} drawn=${info.drawn} ` +
      `lod=${JSON.stringify(info.lodStats)}`
  );
  const nodes = info.nodes ?? [];
  const cx = info.camX ?? 0;
  const cz = info.camZ ?? 0;
  const rows = nodes
    .map((n) => ({
      ...n,
      d: Math.round(Math.hypot(n.x + n.size / 2 - cx, n.z + n.size / 2 - cz)),
      under: cx >= n.x && cx < n.x + n.size && cz >= n.z && cz < n.z + n.size
    }))
    .sort((a, b) => a.d - b.d);
  for (const n of rows) {
    console.log(
      `L${n.level} size=${n.size} at (${n.x},${n.z}) d=${n.d}m morph=${n.morph.toFixed(2)} ` +
        `y=[${n.y0.toFixed(0)},${n.y1.toFixed(0)}]${n.under ? '  <== UNDER CAMERA' : ''}`
    );
  }
} finally {
  await browser.close().catch(() => {});
  await server.close();
}
