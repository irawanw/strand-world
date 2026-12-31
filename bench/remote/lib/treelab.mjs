/* treelab.mjs - the one boot for the oak tree lab on the 3060 (shared by the shot round
 * bench/remote/treelab_shots.mjs and the cost probe bench/remote/treelab_gpu.mjs, so the
 * two measure the SAME page at the SAME size instead of drifting apart).
 * Inputs: { extra } extra URL query (e.g. "t=17" or "leaf3d=0"), { w, h } the 1:1 plate
 *   size, { root } the built dist-treelab directory.
 * Outputs: { site, browser, page, errors, tick, finish } - `tick` awaits two frames (one
 *   frame can still be mid-stream), `finish` closes Chrome and the server and turns the
 *   collected console/page errors plus a failed-link count into an exit code.
 * Invariants: Chrome is ALWAYS closed, even when the page throws - the 3060 is shared and a
 *   stray Chrome there is somebody else's next run blocked. A program that failed to LINK
 *   is a failure, not a warning (TOOL TRAP 3): a shader that does not compile in the lab
 *   does not compile in the game. */
import path from 'node:path';
import { closeChrome, launchChrome, startStaticServer } from './harness.mjs';

export async function openTreelab({ root, extra = '', w = 1600, h = 900 }) {
  const site = await startStaticServer({ root: path.join(root, 'dist-treelab') });
  const browser = await launchChrome();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  await page.setViewport({ width: w, height: h });
  const query = extra ? `&${extra}` : '';
  await page.goto(`${site.url}treelab.html?w=${w}&h=${h}${query}`);
  await page.waitForFunction('window.__LAB && window.__LAB.ready', { timeout: 60000 });
  const tick = () => page.evaluate(
    () => new Promise((r) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(r)))
  );
  return { site, browser, page, errors, tick };
}

/** Close everything, then report. Returns the exit code the caller should set. */
export async function finishTreelab(site, browser, errors, programs) {
  await closeChrome(browser);
  await site.close();
  const failed = programs && programs.failed > 0;
  if (errors.length) console.log('PAGE ERRORS\n' + errors.slice(0, 6).join('\n'));
  if (failed) console.log(`LAB FAIL: ${programs.failedNames.join(' ')}`);
  return errors.length || failed ? 1 : 0;
}
