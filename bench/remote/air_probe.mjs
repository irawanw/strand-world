/* air_probe.mjs - run on the 3060: what does the PAGE think the camera's ground
 * clearance and the aerial fade `uAir` are? (R2 FIX.1b, executor 11-12 13:50)
 *
 * Why: docs/realism/R2_FIX.md FIX.1/FIX.3 say `uAir` is 0 at aer1 because the camera
 * "sits 1.7 m above its own crest". The offline audit `tools/aer_clearance.mjs` says
 * the shipped field puts the ground at 164.3 m under that cam, i.e. 10.3 m of
 * clearance and uAir = 0.085. One of the two is wrong, and the difference decides
 * whether the aerial fade is OFF at aer1 or merely nearly off. The page is the
 * instrument: `__STRAND.heightAt` is the sampler the blades stand on
 * (app/strandApi.ts:338 -> app.ground.heightAt), so this reports what the world code
 * actually reads - not what a local script guesses. `--dump` additionally reads the
 * live `uAir` out of the uniform block (`__STRAND.uniformDump()`), which is slow.
 *
 * Usage: node air_probe.mjs [--cam x,z,y,yaw,pitch,hour] [--query '&real=1'] [--dump]
 * Output: stdout lines `key<TAB>value`: camY, the page's ground under the camera, the
 * clearance, and the fade the config predicts from it. Nothing is written. */
import { distHere, probeArgs, serveAndBoot } from './lib/serveAndBoot.mjs';

const { cam: CAM, query: QUERY, seed: SEED } = probeArgs({
  cam: '-2023.4,-4384.1,174.6,2.5600,-0.6625,8.40',
  query: '&real=1'
});
const DIST = distHere(import.meta.url);
const [cx, , cy] = CAM.split(',').map(Number.parseFloat);

const { page, close } = await serveAndBoot({
  dist: DIST,
  url: `http://127.0.0.1:{PORT}/?seed=${SEED}&cam=${CAM}&quality=high${QUERY}`
});
try {
  const t0 = Date.now();
  const cz = CAM.split(',')[1];
  const out = await page.evaluate(
    `(() => {
      const A = window.__STRAND;
      return { ground: A.heightAt(${cx}, ${cz}), frame: A.info().frame };
    })()`
  );
  const clr = cy - out.ground;
  const t = Math.min(1, Math.max(0, (clr - 6) / 24));
  console.log(`cam\t${CAM}`);
  console.log(`query\t${QUERY}`);
  console.log(`camY\t${cy}`);
  console.log(`groundUnderCam\t${out.ground.toFixed(2)}`);
  console.log(`clearance\t${clr.toFixed(2)}`);
  console.log(`uAir_predicted_from_config\t${(t * t * (3 - 2 * t)).toFixed(4)}`);
  console.log(`frame\t${out.frame}\t(evaluate took ${Date.now() - t0} ms)`);
  /* --dump asks the page for the live uniform too. Expensive: uniformDump walks
   * every ShaderMaterial and serialises every slot, which on this scene takes
   * minutes over CDP (measured: it blew a 150 s timeout at aer1). */
  if (process.argv.includes('--dump')) {
    const t1 = Date.now();
    const rows = await page.evaluate(
      'window.__STRAND.uniformDump().filter((r) => r.k === "uAir").map((r) => [r.m, r.v])'
    );
    for (const [m, v] of rows) console.log(`uAir\t${m} = ${v}`);
    if (rows.length === 0) console.log('uAir\t(no material in this scene carries it)');
    console.log(`dump took ${Date.now() - t1} ms`);
  }
} finally {
  close();
}
