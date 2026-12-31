/* rb_gate.mjs - local driver for the walked-rebuild pop gate (bench/remote/
 * rb_gate.mjs on the 3060). Flow: build (or --noBuild / --dist) -> clear the
 * remote out dir -> rsync dist + harness -> ssh under the golden flock -> pull
 * shots/rb/<label> -> print the per-stop + direction tables + verdict.
 * Verdict (see the remote header): at every stop (forward AND back) the A-vs-B
 * (rebuild) diff must be no larger than the A-vs-C control with no long
 * changed runs (patch strips), and the same position reached fwd vs back
 * must match. The ssh command ends in `; true` so a POP run still ships its
 * artifacts; the JSON verdict line is parsed from the mixed stdout.
 * Exit 0 pass, 1 fail (POP), 2 = 3060 offline.
 * Usage: node tools/rb_gate.mjs --label fix [--stops 5] [--walkM 9.5]
 *        [--noBuild] [--query '&wind=0&gNear=0'] [--res 1280x800]
 * Output: bench/rb/<label>/ - <dir><k>_{a,c,b}.png + rb_gate.json. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH, lockCmd } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'rb');
const remote = createRemote({ timeout: 1800000, label: 'rb gate' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --out shots/rb/${LABEL} --label ${LABEL}` +
  ` --res ${arg('--res', '1280x800')} --seed ${arg('--seed', '7')}` +
  ` --stops ${arg('--stops', '5')} --walkM ${arg('--walkM', '9.5')}` +
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : ` --query '&wind=0'`);

let out = '';
try {
  remote.run('ssh', [...SSH, HOST, `rm -rf ${REMOTE}/shots/rb/${LABEL}`]);
  remote.ensureDirs(['dist', `shots/rb/${LABEL}`]);
  const dist = arg('--dist', '');
  if (dist) remote.shipDistFrom(dist);
  else remote.shipDist();
  remote.shipFiles('rb_gate.mjs');
  // `; true` so a POP (exit 1) still ships its artifacts before the pull.
  out = remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/rb_gate.mjs${args}`) + '; true']);
} catch (e) {
  remote.killScript('rb_gate.mjs');
  remote.offline(e);
}
remote.killScript('rb_gate.mjs');

const localDir = path.join(process.cwd(), 'bench', 'rb', LABEL);
fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
remote.pull(`shots/rb/${LABEL}`, localDir);

const json = JSON.parse(out.split('\n').filter((l) => l.trim().startsWith('{')).at(-1));
console.log('stop      s     dTris   ctrlPx    rbPx | mask  ctrlBand  rbBand  bRun cRun  run@row,x0 patches');
for (const r of json.rows) {
  console.log(`${r.dir}${String(r.k).padEnd(5)} ${String(r.s).padStart(4)}  ` +
    `${String(r.dTris).padStart(8)}  ${String(r.ctrlPx).padStart(7)}  ${String(r.rbPx).padStart(7)} | ` +
    `${String(r.maskPx).padStart(5)}  ` +
    `${String(r.ctrlBandPx).padStart(8)}  ${String(r.rbBandPx).padStart(7)}  ` +
    `${String(r.rbBandRun).padStart(4)} ${String(r.ctrlBandRun).padStart(4)}  ` +
    `${String(r.bandRunAt).padStart(10)} ${String(r.patches).padStart(7)}`);
}
for (const r of json.rows) {
  for (const c of r.bandPatches) console.log(`  ${r.dir}${r.k} band patch`, JSON.stringify(c));
}
console.log('k   arrivalPx  arrBandPx arrBandRun  forcedPx  frBandPx frBandRun');
for (const r of json.dirRows) {
  console.log(`${String(r.k).padStart(2)} ${String(r.arrivalPx).padStart(10)}  ${String(r.arrivalBandPx).padStart(9)}  ` +
    `${String(r.arrivalBandRun).padStart(10)}  ${String(r.forcedPx).padStart(9)}  ` +
    `${String(r.forcedBandPx).padStart(8)} ${String(r.forcedBandRun).padStart(8)}`);
}
console.log(`${LABEL}: ${json.query} verdict=${json.ok ? 'CLEAN' : 'POP'}`);
console.log('artifacts ->', localDir);
if (!json.ok) process.exit(1);
