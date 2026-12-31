/* probe_sea_info.mjs (throwaway) - print __STRAND.info()'s sea block for a pose, so
 * the shot PNGs can be read against the pass telemetry: was refraction/reflection actually
 * drawn this frame, at what scale, and what do the caustic/foam tunables say.
 * Run: npx vite build --logLevel error && node tools/probe_sea_info.mjs [pose] */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';
import { launchLocalChrome, openStrandPage } from './lib/localChrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSE = process.argv[2] ?? 'sea_bed';

const server = await startServer({ root: path.join(ROOT, 'dist'), port: 0 });
const browser = await launchLocalChrome({ protocolTimeout: 300_000 });
try {
  const { page } = await openStrandPage(browser, {
    url: server.url,
    query: `seed=7&pose=${POSE}&quality=low`,
    viewport: { width: 960, height: 540, deviceScaleFactor: 1 },
    consoleLevels: [],
    readyTimeout: 120000
  });
  // String-form evaluates (the shots.mjs convention): the body runs in the page, so
  // writing it as an arrow function would make eslint hunt `window` in Node scope.
  // 20 frames: the sea's ms fields are exponential averages, so a single frame reads
  // far below the steady state.
  for (let i = 0; i < 10; i++) {
    await page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  }
  const info = await page.evaluate(
    'JSON.stringify((window.__STRAND.info().seaMesh ?? window.__STRAND.info()), null, 1)'
  );
  console.log(POSE, info);
} finally {
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
