/* probe_boot.mjs - throwaway: prove the P2.1b boot overlay works end to end.
 * Records every #loaderText / data-stage change and the moment the overlay is
 * removed, screenshots the screen during boot and after `__STRAND.ready`, and
 * prints the macro bake time. A dark "early" frame (mean luminance near the
 * overlay colour) plus a bright "after" frame is the visual proof; the log shows
 * the bar actually advanced, and `loaderGone` proves ready never resolves with
 * the overlay still up.
 * Run: node tools/probe_boot.mjs   (needs `npm run build`) */
import { startLocalProbe, openStrandPage, waitForStrand, waitForReady } from './lib/localChrome.mjs';
import { stats } from './imgstats.mjs';

const { server, browser } = await startLocalProbe();
try {
  const { page } = await openStrandPage(browser, {
    url: server.url,
    query: 'seed=7&pose=default&quality=low',
    consoleLevels: ['error'],
    onError: (type, message) => console.error(type === 'pageerror' ? 'pageerror' : 'console', message),
    beforeGoto: (p) => p.evaluateOnNewDocument(`window.__loaderLog = [];
(() => {
  const seen = { stage: '', bar: '', gone: false };
  const tick = () => {
    const t = Math.round(performance.now());
    const el = document.getElementById('loader');
    if (!el) {
      // this runs before the document exists: only report a removal once the
      // overlay has actually been seen
      if (!seen.gone && seen.stage !== '') {
        seen.gone = true;
        window.__loaderLog.push({ t, removed: true });
      }
      return;
    }
    const stage = el.querySelector('#loaderText')?.textContent ?? '';
    const bar = el.dataset.stage ?? '';
    if (stage !== seen.stage) {
      seen.stage = stage;
      window.__loaderLog.push({ t, stage, bar });
    }
    if (bar !== seen.bar) {
      seen.bar = bar;
      window.__loaderLog.push({ t, stage, bar });
    }
  };
  new MutationObserver(tick).observe(document, {
    childList: true, subtree: true, characterData: true, attributes: true
  });
  // a poll as well, in case mutations coalesce while the bar animates
  const iv = setInterval(tick, 16);
  setTimeout(() => clearInterval(iv), 20000);
})();`),
    waitForStrand: false,
    waitForReady: false
  });
  await page.screenshot({ path: '/tmp/loader_early.png' });
  await waitForStrand(page, 60000);
  await waitForReady(page);
  await page.screenshot({ path: '/tmp/loader_after.png' });
  const out = await page.evaluate(`(() => ({
    log: window.__loaderLog,
    info: window.__STRAND.info(),
    loaderGone: !document.getElementById('loader')
  }))()`);
  const early = stats('/tmp/loader_early.png');
  const after = stats('/tmp/loader_after.png');
  console.log(
    `macroMs=${out.info.macroMs.toFixed(0)} macroReady=${out.info.macroReady} ` +
      `loaderGone=${out.loaderGone}`
  );
  console.log(
    `early mean=${early.meanLum} dark=${early.blackPct}% | after mean=${after.meanLum} ` +
      `dark=${after.blackPct}%`
  );
  for (const row of out.log) {
    console.log(
      `t=${row.t}ms ${row.removed ? 'REMOVED' : `stage="${row.stage}" bar=${row.bar}`}`
    );
  }
} finally {
  await browser.close().catch(() => {});
  await server.close();
}
