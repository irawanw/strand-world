/* page.mjs — app-page boot and readiness helpers for the 3060-side harnesses.
 * Purpose: the probes all repeated the same steps: open a page, wait for the
 * STRAND harness object, await the loading gate, then wait until streaming has
 * settled before measuring. This module names those steps once.
 * Inputs: a Puppeteer page and the app URL / predicates.
 * Outputs: `openAppPage()` returns `{ page, errors }`; the wait helpers resolve
 * when the condition holds.
 * Invariants: readiness never uses a fixed sleep (a fixed delay measures the
 * machine, not the app); CONVERGED is the one definition shared with the shot
 * harness, and it reads only fields `__STRAND.info()` documents.
 * How to change safely: a new stream that draws near the camera adds its
 * `nearDone` term to CONVERGED here, not in a script. */

import { closeChrome, launchChrome } from './chrome.mjs';
import { startStaticServer } from './staticServer.mjs';

/** True only on a frame whose near-field streams have all filled their rings. */
export const CONVERGED =
  'window.__STRAND.info().holes === 0 && window.__STRAND.info().pending === 0 && ' +
  'window.__STRAND.info().inFlight === 0 && window.__STRAND.info().heightErr < 0.05 && ' +
  'window.__STRAND.info().scatter.nearDone === true && ' +
  'window.__STRAND.info().grass.nearDone === true && ' +
  'window.__STRAND.info().bush.nearDone === true && ' +
  'window.__STRAND.info().tree.nearDone === true && ' +
  'window.__STRAND.info().palm.nearDone === true';

/**
 * Open a page, optionally set its viewport, and collect console/page errors.
 * `viewport` is `{ width, height, deviceScaleFactor }` or null to keep the
 * Puppeteer default. `consoleLevels` lists the console types that count as
 * errors; pass [] when the run has no error sink. `onError(type, message)` sees
 * every collected entry.
 */
export async function openAppPage(
  browser,
  { viewport = null, consoleLevels = ['error'], onError } = {}
) {
  const page = await browser.newPage();
  if (viewport) await page.setViewport(viewport);
  const errors = [];
  page.on('pageerror', (e) => {
    const message = String(e.message ?? e).slice(0, 400);
    errors.push(message);
    onError?.('pageerror', message);
  });
  if (consoleLevels.length) {
    page.on('console', (m) => {
      if (!consoleLevels.includes(m.type())) return;
      const message = m.text().slice(0, 400);
      errors.push(message);
      onError?.(m.type(), message);
    });
  }
  /* A 404 or an aborted fetch mid-run is a measurement error, not console
   * noise: the app streams terrain tiles and splat textures while it renders,
   * so a missing one silently changes frame time (docs/G8_PERF.md, 11-06). */
  page.on('requestfailed', (r) => {
    const message =
      `requestfailed ${r.url().slice(0, 300)} ${r.failure()?.errorText ?? ''}`.slice(0, 400);
    errors.push(message);
    onError?.('requestfailed', message);
  });
  page.on('response', (res) => {
    if (res.status() < 400) return;
    const message = `asset ${res.status()} ${res.url().slice(0, 300)}`;
    errors.push(message);
    onError?.('asset', message);
  });
  return { page, errors };
}

/** Navigate to a harness URL and return once the requested lifecycle event fired. */
export async function gotoApp(page, url, { waitUntil = 'load', timeout = 120000 } = {}) {
  await page.goto(url, { waitUntil, timeout });
}

/** Wait until the app has installed `window.__STRAND`. */
export async function waitForStrand(page, timeout = 60000) {
  await page.waitForFunction('window.__STRAND !== undefined', { timeout });
}

/** Await the app's own loading gate (assets, workers, first frames). */
export async function waitForReady(page) {
  await page.evaluate('window.__STRAND.ready');
}

/** Wait until the near-field streams have settled; defaults to CONVERGED. */
export async function waitForConverged(page, expression = CONVERGED, timeout = 180000) {
  await page.waitForFunction(expression, { timeout });
}

/**
 * Page predicate: the grass churn counters (published once a second) have been
 * zero for `ms` milliseconds. Any churn resets the timer, so a single quiet poll
 * cannot land in the stale window right after a pose change.
 */
export function churnQuietExpr(ms = 2500) {
  return (
    '(() => {' +
    'const g = window.__STRAND.info().grass;' +
    'const q = g.buildsPerS === 0 && g.evictionsPerS === 0 &&' +
    'g.resamplesPerS === 0 && g.rebuildsPerS === 0;' +
    'if (!q) { window.__churnQuiet0 = 0; return false; }' +
    'if (!window.__churnQuiet0) window.__churnQuiet0 = performance.now();' +
    `return performance.now() - window.__churnQuiet0 > ${ms};` +
    '})()'
  );
}

/** Wait for churn to stay quiet for `ms` (default 2500 = one publish window). */
export async function waitForChurnQuiet(page, ms = 2500, { timeout = 60000 } = {}) {
  await page.waitForFunction(churnQuietExpr(ms), { timeout, polling: 500 });
}

/** Wait until `info().frame` has advanced past `n` (warm-up, not convergence). */
export async function waitForFrameAbove(page, n, timeout = 60000) {
  await page.waitForFunction(`window.__STRAND.info().frame > ${n}`, { timeout });
}

/** Wait for `n` more APP frames (not renderer.render calls). */
export async function waitForAppFrames(page, n, timeout = 300000) {
  const f0 = await page.evaluate('window.__STRAND.info().appFrames');
  await page.waitForFunction(`window.__STRAND.info().appFrames >= ${f0 + n}`, { timeout });
}

/** The standard field-warm prefix for walking/rebuild probes: warm `warm`
 * frames, wait for the bootstrap SETTLE, then for churn quiet `quietMs`.
 * Timeouts are warnings, not throws: a probe must still measure. */
export async function warmSettleQuiet(page, log, { warm = 30, quietMs = 2500 } = {}) {
  const f0 = await page.evaluate('window.__STRAND.info().frame');
  await page.waitForFunction(`window.__STRAND.info().frame > ${f0} + ${warm}`, { timeout: 120000 });
  await page.waitForFunction(SETTLE, { timeout: 240000, polling: 250 }).catch(() => log('settle timeout'));
  await page.waitForFunction(churnQuietExpr(quietMs), { timeout: 60000, polling: 500 }).catch(() => log('quiet timeout'));
}

/** Page expression: resolve the app's `gpuReport()` once its GPU queries have
 * drained, or after 90 app frames so a driver that never answers cannot hang.
 * Shared by the remote GPU-segment probe and the local GPU sweep. */
export const GPU_REPORT_POLL = `(() => new Promise((done) => {
    const S = window.__STRAND;
    const f0 = S.info().appFrames;
    const poll = () => {
      const r = S.gpuReport();
      if (r.outstanding === 0 || S.info().appFrames > f0 + 90) done(r);
      else requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }))()`;

/** The bootstrap settle: the loader has handed off, no holes are pending and no
 * terrain request is in flight. Used before any measurement that is not a shot. */
export const SETTLE = `(() => { const i = window.__STRAND.info();
  return i.holes === 0 && i.pending === 0 && i.inFlight === 0; })()`;

/** The stricter shot settle: tiles baked, no holes/in-flight work, height error
 * inside the failure bar, and every near-field stream filled its ring. */
export const SETTLE_STREAMS = `(() => { const i = window.__STRAND.info();
  return (i.tiles === null || (i.tiles.pending === 0 && i.tiles.queued === 0 &&
    i.holes === 0 && i.inFlight === 0 && i.heightErr < 0.05)) &&
    i.scatter.nearDone === true && i.grass.nearDone === true &&
    i.bush.nearDone === true && i.tree.nearDone === true && i.palm.nearDone === true; })()`;

/** Wait for a settle predicate (default SETTLE); a caller may pass CONVERGED or
 * SETTLE_STREAMS when it needs a stricter gate. */
export async function settle(page, { expression = SETTLE, timeout = 180000 } = {}) {
  await page.waitForFunction(expression, { timeout });
}

/**
 * One boot sequence for every harness page: open it, set the viewport, collect
 * console/page errors, navigate, wait for `__STRAND`, then await the app's own
 * `ready` promise. `query` is appended to `url` (with `?` or `&`); `beforeGoto`
 * runs after the page exists and before navigation (tracing, CDP setup).
 */
export async function navigateStrandPage(
  page,
  {
    url,
    query = '',
    waitUntil = 'load',
    gotoTimeout = 120000,
    readyTimeout = 60000,
    waitForStrand: waitStrand = true,
    waitForReady: waitReady = true
  } = {}
) {
  const target = query
    ? `${url}${url.includes('?') ? '&' : '?'}${query.replace(/^\?/, '')}`
    : url;
  await gotoApp(page, target, { waitUntil, timeout: gotoTimeout });
  if (waitStrand) await waitForStrand(page, readyTimeout);
  if (waitReady) await waitForReady(page);
  return target;
}

export async function openStrandPage(browser, options = {}) {
  const { viewport = null, consoleLevels = ['error'], onError, beforeGoto } = options;
  const { page, errors } = await openAppPage(browser, { viewport, consoleLevels, onError });
  if (beforeGoto) await beforeGoto(page);
  const url = await navigateStrandPage(page, options);
  return { page, errors, url };
}

/** One-shot probe run: static server over `root`, GPU Chrome, the bench page
 * (`query`) and the gpuBackend read, then `body({ page, backend })` with
 * teardown guaranteed - the identical boot+finally prefix the one-shot probes
 * carried. Chrome is ALWAYS closed here; it must never be left on the 3060. */
export async function runBenchProbe({ root, query, viewport, onError }, body) {
  const server = await startStaticServer({ root });
  const browser = await launchChrome({ gpu: 'webgl' });
  try {
    const { page } = await openStrandPage(browser, {
      url: server.url,
      query,
      viewport,
      gotoTimeout: 180000,
      readyTimeout: 180000,
      onError
    });
    const backend = await page.evaluate('window.__STRAND.info().gpuBackend');
    return await body({ server, browser, page, backend });
  } finally {
    await closeChrome(browser);
    await server.close();
  }
}

/** runBenchProbe with the standard bench query: `bench=1&seed=<seed>&
 * quality=high<query>` (the one-shot probes all used exactly this). */
export async function runStrandProbe({ root, seed, query = '', viewport, onError }, body) {
  return runBenchProbe({ root, query: `bench=1&seed=${seed}&quality=high${query}`, viewport, onError }, body);
}
