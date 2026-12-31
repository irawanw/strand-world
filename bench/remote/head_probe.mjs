/* eslint-disable no-undef -- runs in the PAGE through page.evaluate. */
/* head_probe.mjs - P3i (planner 03:25): why are 35 daisy heads under the sward with `?trail=`?
 *
 * Purpose: `plant_dump.mjs` proved the plants are the same instances at the same XZ with the
 * same stem length, yet the path arm does not show their heads. Three things can do that:
 * the head world Y (the seat, or the head band the stem solves into), the grass height the
 * vertex gets, or the EYE (the worn tread moves the ground the camera stands on, and a lower
 * eye looks up INTO the sward). This prints all three for each arm:
 *   - per species: n, mean seat Y, mean head Y (seat + stem), mean stem, and the top decile
 *     of head Y - a band shift shows as a mean move, a band-clamp as a decile move;
 *   - the camera: `info().forb.camY / groundY / agl`, which is the eye and the CPU ground
 *     under it, straight from the telemetry the walk tools already read;
 *   - every shader uniform in the scene (`uniformDump()`), so a grass or forb number the
 *     composition arms shows up as a key whose value differs between the two arms.
 * Inputs: 2+ URLs. Outputs: one JSON line per arm, then the uniform dump as `U <key>=<v>`.
 * Invariants: read-only, one Chrome, every run under ~/strand-golden.lock. It is a debug
 *     probe: it stays only until the head question is answered.
 * How to change safely: `uniformDump` flattens nested uniforms to dotted keys - compare keys,
 *     do not pretty-print, or the diff tool will not see a moved vector. */
import puppeteer from 'puppeteer-core';

const CHROME = '/usr/bin/google-chrome';
const argv = process.argv.slice(2);
const WANT_UNI = argv.includes('--uni');
const urls = argv.filter((a) => a.startsWith('http'));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--no-sandbox']
});

const SPECIES = ['dandelion', 'daisy', 'yarrow'];

for (const url of urls) {
  const p = await browser.newPage();
  await p.setViewport({ width: 1280, height: 720 });
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 90000 });
  await new Promise((r) => setTimeout(r, 9000));
  const out = await p.evaluate((names) => {
    const S = window.__STRAND;
    const info = S.info();
    const per = names.map((nm, sp) => {
      const rows = S.forbDump(sp, 4000);
      const ys = rows.map((r) => r.y).sort((a, b) => a - b);
      const hy = rows.map((r) => r.y + r.stemH).sort((a, b) => a - b);
      const st = rows.map((r) => r.stemH).sort((a, b) => a - b);
      const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
      const q = (a, f) => (a.length ? a[Math.min(a.length - 1, Math.floor(f * a.length))] : 0);
      return {
        sp: nm,
        n: rows.length,
        seatY: +mean(ys).toFixed(3),
        headY: +mean(hy).toFixed(3),
        stem: +mean(st).toFixed(3),
        headY_p90: +q(hy, 0.9).toFixed(3),
        stem_p90: +q(st, 0.9).toFixed(3)
      };
    });
    return {
      per,
      cam: {
        camY: info.forb && info.forb.camY,
        groundY: info.forb && info.forb.groundY,
        agl: info.forb && info.forb.agl,
        drawn: info.forb && info.forb.plants
      },
    };
  }, SPECIES);
  console.log(JSON.stringify({ arm: urls.indexOf(url), u: url.slice(-40), per: out.per, cam: out.cam }));
  /* The uniform dump is the heavy half, so it is its own call: in one evaluate the whole
   * page-side walk plus the plant lists blew the CDP protocol timeout (P3i). */
  if (WANT_UNI) {
    const flat = await p.evaluate(() => {
      const out = {};
      for (const m of window.__STRAND.uniformDump()) {
        for (const [k, v] of Object.entries(m)) {
          out[k] = Array.isArray(v) ? v.map((n) => +Number(n).toFixed(3)).join(',') : String(v);
        }
      }
      return out;
    });
    for (const [k, v] of Object.entries(flat).sort()) console.log(`U ${k}=${v}`);
  }
  await p.close();
}
await browser.close();
