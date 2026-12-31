/* rebuild_diff.mjs - local driver for the grass rebuild determinism probe
 * (bench/remote/rebuild_diff.mjs on the 3060). Flow: build (or --noBuild /
 * --dist <dir>) -> clear the remote out dir -> rsync dist + probe -> ssh under
 * the golden flock -> pull shots/rebuild/<label> -> print the per-rebuild
 * table + verdict.
 *
 * Verdict (see the remote header): with `?wind=0` a forced rebuild at a still
 * camera must leave the near band PIXEL-identical (maxAbs == 0). Any changed
 * pixel means the rebuild re-randomizes the field - the pop the user reported.
 * Exit 1 when the verdict is not ok.
 *
 * Usage: node tools/rebuild_diff.mjs --label fix [--rebuilds 3]
 *        [--cam 'x,z,y,yaw,pitch,tHours'] [--band x0,y0,x1,y1]
 *        [--query '&wind=0'] [--res 1280x800] [--noBuild] [--dist /tmp/head_wt]
 * Output: bench/rebuild/<label>/ - a.png, b<i>.png, rebuild_diff.json.
 * Exit: 0 deterministic, 1 pop (changed pixels), 2 = 3060 offline. Chrome is
 * never killed here; only our own remote script is, and the flock serialises
 * the shared GPU. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH, lockCmd } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'rebuild');
const remote = createRemote({ timeout: 1800000, label: 'rebuild probe' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --out shots/rebuild/${LABEL} --label ${LABEL}` +
  ` --res ${arg('--res', '1280x800')} --seed ${arg('--seed', '7')}` +
  ` --rebuilds ${arg('--rebuilds', '3')} --steps ${arg('--steps', '6')}` +
  (arg('--cam', '') ? ` --cam '${arg('--cam', '')}'` : '') +
  (arg('--band', '') ? ` --band '${arg('--band', '')}'` : '') +
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : ` --query '&wind=0'`);

let out = '';
try {
  remote.run('ssh', [...SSH, HOST, `rm -rf ${REMOTE}/shots/rebuild/${LABEL}`]);
  remote.ensureDirs(['dist', `shots/rebuild/${LABEL}`]);
  const dist = arg('--dist', '');
  if (dist) remote.shipDistFrom(dist);
  else remote.shipDist();
  remote.shipFiles('rebuild_diff.mjs');
  out = remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/rebuild_diff.mjs${args}`)]);
} catch (e) {
  remote.killScript('rebuild_diff.mjs');
  remote.offline(e);
}
remote.killScript('rebuild_diff.mjs');

const localDir = path.join(process.cwd(), 'bench', 'rebuild', LABEL);
fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
remote.pull(`shots/rebuild/${LABEL}`, localDir);

for (const line of out.trim().split('\n').slice(0, -1)) console.log(line);
const json = JSON.parse(out.trim().split('\n').at(-1));
console.log('i  maxAbs  changedPx  changedFrac  lumaDelta  rebuildsPerS');
for (const r of json.rows) {
  console.log(`${String(r.i).padStart(1)}  ${String(r.maxAbs).padStart(6)}  ` +
    `${String(r.changedPx).padStart(9)}  ${String(r.changedFrac).padStart(11)}  ` +
    `${String(r.bandLumaDelta).padStart(9)}  ${String(r.rebuildsPerS).padStart(12)}`);
}
console.log(`${LABEL}: wind=${json.windMps} m/s verdict=${json.ok ? 'DETERMINISTIC' : 'POP'}`);
console.log('artifacts ->', localDir);
if (!json.ok) process.exit(1);
