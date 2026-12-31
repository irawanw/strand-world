/* probe_gpu_sweep.mjs — local (SwiftShader) check of the GPU-segment machinery
 * that tools/pl_gpu_segments.mjs runs on the 3060. Purpose: prove the API works
 * before spending a shared-GPU run: the timer extension is present or honestly
 * `unsupported`, `startGpuSweep` returns one state per drawing system, every state
 * produced a query (`main:<system>` in the report), hiding really changes the frame
 * (draw calls drop), and nothing throws.
 * The MILLISECONDS here are SwiftShader's and mean nothing; read them only for
 * "is one state clearly more expensive than the baseline".
 * Usage: node tools/probe_gpu_sweep.mjs [--pose veg_walk] [--frames 4]
 *        [--quality low] [--seed 7]
 * Requires `npx vite build` first (it serves dist/ like tools/shots.mjs). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';
import {
  launchLocalChrome,
  CONVERGED,
  GPU_REPORT_POLL,
  openStrandPage,
  settle
} from './lib/localChrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const key = name.startsWith('--') ? name : `--${name}`;
  const i = argv.indexOf(key);
  return i >= 0 ? argv[i + 1] : dflt;
};
const POSE = arg('--pose', 'veg_walk');
const FRAMES = Number(arg('--frames', '4'));
const QUALITY = arg('--quality', 'low');
const SEED = arg('--seed', '7');

const server = await startServer({ root: path.join(ROOT, 'dist'), port: 0 });
const browser = await launchLocalChrome({ protocolTimeout: 900_000 });

const errors = [];
try {
  const { page, url } = await openStrandPage(browser, {
    url: server.url,
    query: `bench=1&seed=${SEED}&pose=${POSE}&quality=${QUALITY}`,
    viewport: { width: 640, height: 360, deviceScaleFactor: 1 },
    consoleLevels: ['error'],
    onError: (_type, message) => errors.push(message),
    gotoTimeout: 180000
  });
  console.log('goto', url);
  await settle(page, { expression: CONVERGED, timeout: 600000 });
  console.log('timer:', await page.evaluate('window.__STRAND.info().gpuTimer'));

  // draw calls with everything on, then per state: hiding a drawing system must
  // drop the calls, and the drop is that system's draw count.
  const states = await page.evaluate(`window.__STRAND.startGpuSweep(${FRAMES})`);
  console.log('states:', states.join(', '));
  // APP frames, not info().frame: the latter counts every renderer.render call, so the
  // sea's offscreen passes inflate it (see App.appFrames).
  const need = states.length * FRAMES + 8;
  const f0 = await page.evaluate('window.__STRAND.info().appFrames');
  await page.waitForFunction(`window.__STRAND.info().appFrames >= ${f0 + need}`, {
    timeout: 900000
  });
  const rep = await page.evaluate(GPU_REPORT_POLL);
  await page.evaluate('window.__STRAND.stopGpuSweep()');
  console.log('outstanding:', rep.outstanding, 'lost:', rep.lost);
  console.log('calls per state:', JSON.stringify(rep.calls));
  for (const [k, v] of Object.entries(rep.segments)) console.log(`  ${k.padEnd(18)} ${v} ms`);
  const missing = states.filter((s) => s !== 'none' && rep.segments[`main:${s}`] === undefined);
  console.log(missing.length ? `MISSING STATES: ${missing.join(',')}` : 'every state measured');
} finally {
  await browser.close().catch(() => {});
  await server.close();
}
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no console errors');
process.exit(errors.length ? 1 : 0);
