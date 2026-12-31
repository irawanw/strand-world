/* probePage.mjs - the shared Chrome page boot for the tools/ probes.
 *
 * Purpose: every probe opens the same way (one page, console/page errors collected,
 * a fixed viewport, the deployed /x10sea/ URL, the loader wait) and the copies had
 * already started to drift. One helper keeps "which URL, which errors" identical.
 * Inputs: a puppeteer browser, the query string (or a full http(s) URL), an error
 * array to fill, and `{ width, height, settleMs }`.
 * Outputs: `{ page, booted }` - `booted` is false when the loader never cleared, which
 * the caller reports instead of measuring (a cert flake looks exactly like that).
 * Invariants: no navigation beyond the one `goto`; errors are pushed as strings.
 * How to change safely: keep the local-file branch (a bare `?q` means the deployed
 * demo) - the probes rely on it to compare a build against the live page. */
/** One Chrome with the WebGPU flags every sea/terrain probe uses. */
export async function launchProbe() {
  const puppeteer = (await import('puppeteer-core')).default;
  const { chromeArgs } = await import('../chrome-flags.mjs');
  return puppeteer.launch({
    executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 300000,
    args: chromeArgs('webgpu', { extra: ['--ignore-certificate-errors'] })
  });
}

export async function openProbePage(browser, query, errs, opts = {}) {
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  const settleMs = opts.settleMs ?? 90000;
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 240)); });
  page.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 240)));
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  const url = query.startsWith('http') ? query : `https://strand.example.com/x10sea/?${query}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try {
    await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: settleMs });
  } catch { /* booted=false reports it */ }
  const booted = await page.evaluate(() => typeof globalThis.window.__STRAND !== 'undefined');
  return { page, booted, url };
}

/** Boot one probe page, hand it to `fn`, and always close Chrome. A boot that never
 * clears the loader is reported as one JSON line (a cert flake looks exactly like it),
 * so every probe answers even when the page does not. */
export async function withProbePage(query, fn, opts = {}) {
  const browser = await launchProbe();
  const errs = [];
  try {
    const { page, booted } = await openProbePage(browser, query, errs, opts);
    if (!booted) {
      console.log(JSON.stringify({ query: query.slice(-60), boot: false, errCount: errs.length }));
      return;
    }
    await fn({ page, errs });
  } finally {
    await browser.close();
  }
}
