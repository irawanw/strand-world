/* uniformDump.mjs - run on the 3060: boot the page once and print every
 * `__STRAND.uniformDump()` returns (R-F2i, planner 09:09). Nothing is written.
 * Usage: node uniformDump.mjs [--cam x,z,y,yaw,pitch,hour] [--query '&habitatLab=1'] */
import { distHere, probeArgs, serveAndBoot } from './lib/serveAndBoot.mjs';

const { cam: CAM, query: QUERY, seed: SEED } = probeArgs({
  cam: '-1828.6,-4033.5,22,0,-0.3,8.40', query: ''
});
const DIST = distHere(import.meta.url);

const { page, close } = await serveAndBoot({
  dist: DIST,
  url: `http://127.0.0.1:{PORT}/?seed=${SEED}&cam=${CAM}&quality=high${QUERY}`
});
try {
  const rows = await page.evaluate('window.__STRAND.uniformDump()');
  for (const r of rows) console.log(`${String(r.m)}|${String(r.k)}|${JSON.stringify(r.v)}`);
} finally {
  close();
}
