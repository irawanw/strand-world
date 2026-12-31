/* lab_probe.mjs - where the flower lab actually stands (3060 side).
 * Purpose: prove the two things the lab's acceptance line claims - (a) with
 * `?flowerLab=1` the ONLY flowers in the world are the 26 rows of
 * config/flowerLab.ts, and (b) each lab camera is at the height its crop needs,
 * measured against the SAME ground the mesh draws (`__STRAND.heightAt`), not the
 * band rule's warped height. SwiftShader cannot show the crops, so this runs on
 * the 3060 and prints telemetry instead of pixels.
 * Inputs: --cams (JSON list of {name, cam:"x,z,y,yaw,pitch,tHours"}), --query
 *   (default '&flowerLab=1'), --seed.
 * Output: one JSON line: per cam the ground height under it, the eye height above
 *   that ground, the forb cell/plant census and, per species, the DRAWN plant
 *   nearest the camera with its world x,y,z and distance in metres (that is what
 *   aims a crop: the config row is not the instance position).
 * How to change safely: keep the settle sequence (setPose -> frames -> settle +
 *   churn quiet) or the census counts a half-streamed window. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, warmSettleQuiet, runStrandProbe } from './lib/harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
/** The three lab crops, same numbers as tools/lab_cams.json. */
const DEFAULT_CAMS = [
  { name: 'lab_top', cam: '-1838.1,-4070.1,28.16,-2.3562,-0.6200,8.40' },
  { name: 'lab_eye', cam: '-1837.1,-4067.4,26.91,-0.2170,0.1000,8.40' },
  { name: 'lab_single', cam: '-1836.9,-4068.05,27.26,-0.1840,-0.0000,8.40' }
];
/* --cams takes a file path or an inline JSON list: the driver ships only this
 * script, so an inline list is how a caller picks other cameras. */
const CAMS_ARG = arg('--cams');
const CAMS = CAMS_ARG
  ? JSON.parse(CAMS_ARG.trim().startsWith('[') ? CAMS_ARG : fs.readFileSync(CAMS_ARG, 'utf8'))
  : DEFAULT_CAMS;
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '&flowerLab=1');
const VP = { width: 1280, height: 800, deviceScaleFactor: 1 };
const log = (...a) => console.error('[lab]', ...a);

const poseOf = (cam) => {
  const [x, z, y, yaw, pitch, timeOfDay] = cam.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay };
};

const summary = await runStrandProbe(
  { root: ROOT, seed: SEED, query: QUERY, viewport: VP, onError: (t, m) => log('pageerr', t, m) },
  async ({ page }) => {
    const rows = [];
    for (const cam of CAMS) {
      const p = poseOf(cam.cam);
      const f0 = await page.evaluate('window.__STRAND.info().frame');
      await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(p)})`);
      await page.waitForFunction(`window.__STRAND.info().frame > ${f0} + 30`, { timeout: 120000 });
      await warmSettleQuiet(page, log);
      const row = await page.evaluate(
        `(() => { const S = window.__STRAND, i = S.info();
          const g = S.heightAt(${p.x}, ${p.z});
          return { name: '${cam.name}', ground: +g.toFixed(2),
            eyeM: +(${p.y} - g).toFixed(2),
            camY: +i.forb.camY.toFixed(2), groundY: +i.forb.groundY.toFixed(2),
            agl: +i.forb.agl.toFixed(2),
            cells: i.forb.cells, plants: i.forb.plants, species: i.forb.species,
            yarrow: S.forbDump(2, 6), daisy: S.forbDump(1, 2),
            hab: window.__HAB
              ? { ready: window.__HAB.ready, views: window.__HAB.views,
                  setView: window.__HAB.setView('m1') ? 'm1' : null, stats: window.__HAB.stats() }
              : null,
            nearest: i.forb.nearest.map((n, k) => ({ sp: k, x: +n.x.toFixed(2), y: +n.y.toFixed(2), z: +n.z.toFixed(2), d: +Math.sqrt(n.d2).toFixed(2) })) }; })()`
      );
      rows.push(row);
      log(cam.name, JSON.stringify(row));
    }
    return { ok: rows.every((r) => r.plants > 0), rows };
  }
);
console.log(JSON.stringify(summary));
process.exit(summary.ok ? 0 : 1);
