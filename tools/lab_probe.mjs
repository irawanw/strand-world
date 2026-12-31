/* lab_probe.mjs - ship the build plus bench/remote/lab_probe.mjs to the 3060 and
 * print where the flower lab actually stands (docs/G10_FLOWERS.md): the ground
 * under each lab camera, the eye height above it, and the forb census that proves
 * only the formation rows draw. Chrome runs only on the 3060 (AGENTS rule).
 * Run: node tools/lab_probe.mjs [--noBuild] [--query '&flowerLab=1']
 *      [--cams tools/lab_cams.json]  (default: the three context cams)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const remote = createRemote({ timeout: 900000, label: 'flower lab' });
remote.build(argv.includes('--noBuild'));

let json;
try {
  remote.ensureDirs(['dist']);
  /* --remoteDist: keep the dist the box already holds (the fresh one staged by
   * tools/rf.sh build). shipDist() here silently replaced the box's fresh bundle
   * with this repo's stale local build and voided a whole round (planner 01:37). */
  if (!argv.includes('--remoteDist')) remote.shipDist();
  remote.shipFiles('lab_probe.mjs');
  /* --cams takes a file path or an inline JSON list (the remote script parses
   * both), so a caller can aim one probe camera without writing a file. */
  const camsArg = flag(argv, '--cams');
  const cams = camsArg
    ? ` --cams '${camsArg.trim().startsWith('[') ? camsArg : fs.readFileSync(camsArg, 'utf8').replace(/\s+/g, ' ')}'`
    : '';
  const out = remote.runScript(
    'lab_probe.mjs',
    `--query '${arg('--query', '&flowerLab=1')}'${cams}`
  );
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.killScript('lab_probe.mjs');
  remote.offline(e);
}
remote.killScript('lab_probe.mjs');

const date = new Date().toISOString().slice(0, 10);
const file = path.join(process.cwd(), 'bench', `${date}_lab_probe.json`);
fs.writeFileSync(file, JSON.stringify(json, null, 2));
for (const r of json.rows) {
  const near = r.nearest
    .map((n) => `sp${n.sp} (${n.x},${n.y},${n.z}) ${n.d}m`)
    .join('  ');
  console.log(
    `${r.name.padEnd(11)} ground ${r.ground} eye ${r.eyeM} m (agl ${r.agl}) cells ${r.cells}` +
      ` plants ${r.plants} per species [${r.species}]  ${near}` +
      `\n    yarrow bake: ${(r.yarrow ?? []).map((p) => `(${p.x},${p.z}) y${p.y} head${p.headD}`).join(' ') || 'NONE'}` +
      `\n    daisy  bake: ${(r.daisy ?? []).map((p) => `(${p.x},${p.z}) y${p.y} head${p.headD}`).join(' ') || 'NONE'}`
  );
  if (r.hab)
    console.log(
      `    __HAB ready=${r.hab.ready} setView=${r.hab.setView} views=[${r.hab.views}] ` +
        `stats=${JSON.stringify(r.hab.stats)}`
    );
}
console.log(`wrote ${file}`);
