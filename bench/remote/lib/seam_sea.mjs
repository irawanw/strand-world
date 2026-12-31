/* seam_sea.mjs - (C) SEA-POP mode for the seam gate (11-06 repro).
 * Bug: at grass, looking down the sea's occlusion query proved "hidden"; after
 * looking back up the sea never came back - a hidden mesh draws no query, so a
 * proven-hidden verdict could not refresh itself. The fix (waterSurface re-arms
 * the verdict when the view goes stale) must make the sea draw again within one
 * frame of a real view change.
 * Test per cam (entries carrying BOTH `cam` = look-down pose and `cam2` =
 * look-up pose, same position, sea on screen when up):
 *   1. setPose(cam) and warm until info().seaHidden === true. The down view
 *      must PROVE hidden; if it never does, the cam is inconclusive and the
 *      row fails - the gate may not pass vacuously on a cam that hides nothing.
 *   2. setPose(cam2), warm a few frames (the turn is > the re-arm gate, so the
 *      re-arm lands on the first stale frame; a few frames cover the 2-frame
 *      matrix/query latency).
 *   3. assert info().seaHidden === false.
 * Outputs: rows { cam, hiddenDown, hiddenUp, downFrames, ok } + per-cam JSON +
 *   `sea_<name>_down/up.png` plates. Invariants: reads __STRAND.info() only;
 *   no scene mutation; one page for all cams. */
import fs from 'node:fs';
import path from 'node:path';
import { openStrandPage } from './harness.mjs';
import { savePng } from './capture.mjs';

/** "x,z,y,yaw,pitch,tHours" -> the Pose object setPose takes (see seam_gate). */
const poseOf = (cam) => {
  const [x, z, y, yaw, pitch, tHours] = cam.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: tHours / 24 };
};

const frames = (n) =>
  `(async () => { for (let i = 0; i < ${n}; i++) await new Promise((r) => requestAnimationFrame(r)); })()`;

const HIDDEN = 'window.__STRAND.info().seaHidden === true';

/** Run the sea-pop cycle for every cam that carries a `cam2`. Fails closed:
 * a down view that never proves hidden is a broken cam, not a pass. */
export async function seaCams(browser, url, cams, { query, viewport, out, log }) {
  const res = await openStrandPage(browser, {
    url, query, viewport, gotoTimeout: 180000, readyTimeout: 180000,
    onError: (t, m) => log('pageerr', t, m)
  });
  const page = res.page;
  const backend = await page.evaluate('window.__STRAND.info().gpuBackend');
  const rows = [];
  for (const { name, cam, cam2 } of cams) {
    if (!cam2) { log('sea: no cam2 (up pose) for', name, '- skipped'); continue; }
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poseOf(cam))})`);
    let downFrames = 0;
    const hasField = await page.evaluate('typeof window.__STRAND.info().seaHidden === "boolean"');
    let hiddenDown = false;
    while (downFrames < 240) {
      await page.evaluate(frames(10));
      downFrames += 10;
      hiddenDown = await page.evaluate(HIDDEN);
      if (hiddenDown) break;
    }
    await savePng(page, backend, path.join(out, `sea_${name}_down.png`));
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poseOf(cam2))})`);
    await page.evaluate(frames(8));
    const hiddenUp = await page.evaluate(HIDDEN);
    await savePng(page, backend, path.join(out, `sea_${name}_up.png`));
    const ok = hasField && hiddenDown && !hiddenUp;
    fs.writeFileSync(path.join(out, `sea_${name}.json`), JSON.stringify(
      { name, cam, cam2, hasField, hiddenDown, hiddenUp, downFrames, ok, consoleErrors: res.errors }, null, 2));
    log('sea', name.padEnd(9), hasField ? '' : 'NO-FIELD(FAIL)', 'down', hiddenDown ? 'hidden' : 'NOT-hidden',
      'up', hiddenUp ? 'STILL-HIDDEN(FAIL)' : 'visible', 'downFrames', downFrames);
    rows.push({ cam: name, hasField, hiddenDown, hiddenUp, downFrames, ok });
  }
  await page.close();
  return rows;
}
