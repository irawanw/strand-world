/* mesh_probe.mjs — RUNS ON THE 3060 BOX; the local side is shipped by the
 * remote drivers in tools/lib/remote.mjs.
 * Purpose: name WHICH instanced grass/turf meshes actually carry triangles in
 * the main pass after a pose settles. Reads `window.__STRAND.info().tris`
 * (debug/triCensus.ts) — no screenshots.
 * Inputs: `--pose`, `--seconds`, `--quality`, `--seed`, `--angle`, `--query`.
 * Output: one JSON line on stdout (pose, calls, triangles, grass meshes, the
 * first console errors); diagnostics go to stderr.
 * Invariants: one Chrome, closed on every path; the pose is not shot until the
 * loader overlay has gone, because the overlay is not part of the app frame.
 * How to change safely: the harness (server/Chrome/page) lives in lib/harness.mjs;
 * this file keeps only what is specific to the mesh census. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, startStaticServer, launchChrome, closeChrome, openStrandPage } from './lib/harness.mjs';

const argv = process.argv.slice(2);
const POSE = flag(argv, 'pose', 'veg_walk');
const SECONDS = Number(flag(argv, 'seconds', '12'));
const QUALITY = flag(argv, 'quality', 'high');
const SEED = flag(argv, 'seed', '7');
const ANGLE = flag(argv, 'angle', 'gl-egl');
const QUERY = flag(argv, 'query', '');
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');

const server = await startStaticServer({ root: DIST });
/* `--angle` is forwarded as the backend argument, matching the historical call:
 * anything other than 'webgpu' selects the proven WebGL flag set. */
const browser = await launchChrome({ gpu: ANGLE, protocolTimeout: 120_000 });
let out;
try {
  const { page, errors } = await openStrandPage(browser, {
    url: `${server.url}index.html`,
    query: `seed=${SEED}&pose=${POSE}&quality=${QUALITY}${QUERY}`,
    consoleLevels: ['error', 'warning'],
    waitUntil: 'domcontentloaded'
  });
  await page.waitForFunction(
    'window.__STRAND !== undefined && !document.getElementById("loader")',
    { timeout: 120_000 }
  );
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  const info = await page.evaluate('window.__STRAND.info()');
  const byName = info.tris?.byName ?? [];
  const rows = byName.filter(([name]) => /grass|turf|tuft/i.test(String(name)));
  out = {
    pose: POSE,
    calls: info.calls,
    triangles: info.triangles,
    grassMeshes: rows,
    errors: errors.slice(0, 6)
  };
} finally {
  await closeChrome(browser);
  await server.close();
}
process.stdout.write(`${JSON.stringify(out)}\n`);
process.exit(0);
