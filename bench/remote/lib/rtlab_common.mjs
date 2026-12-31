/* rtlab_common.mjs - shared arm runner for the rtlab bench harnesses (rtlab_batch,
 * rtlab_gate). Purpose: one browser, one static server, one page per arm; wait for
 * window.__RT.done; collect a row; write JSON; print one PREFIX line per arm.
 * Inputs: browser, server, arms [[query, meta], ...], outTag, prefix.
 * Invariants: each arm is a fresh page (no state leak); page closed in finally; errors
 *   become a row with an error field, never a thrown harness crash.
 */
import fs from 'node:fs';
import { PNG } from 'pngjs';

export async function runArms(browser, server, arms, outTag, prefix, pageName = 'rtlab.html') {
  const rows = [];
  let ai = 0;
  for (const [query, meta] of arms) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
    try {
      await page.goto(`${server.url}/${pageName}?${query}`, { waitUntil: 'load', timeout: 120000 });
      await page.waitForFunction('window.__RT && window.__RT.done === true', { timeout: 600000 });
      const r = await page.evaluate('JSON.parse(JSON.stringify(window.__RT))');
      // Keep the whole result (R1 and R1c use different field names), minus the big plate.
      const { plate, ...rest } = r;
      const row = { ...meta, ...rest, meta };
      delete row.meta;
      rows.push(row);
      console.log(prefix, JSON.stringify(row));
      if (plate) {
        const png = new PNG({ width: r.w, height: r.h });
        png.data = Buffer.from(plate, 'base64');
        fs.writeFileSync(`out/${outTag}_${ai}.png`, PNG.sync.write(png));
      }
    } catch (e) {
      const row = { ...meta, error: String(e).slice(0, 200), errs };
      rows.push(row);
      console.log(prefix, JSON.stringify(row));
    }
    await page.close();
    ai++;
  }
  fs.writeFileSync(`out/${outTag}.json`, JSON.stringify(rows, null, 2));
  return rows;
}
