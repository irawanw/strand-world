/* reveal_probe.mjs - local driver for the arrival-reveal probe
 * (bench/remote/reveal_probe.mjs on the 3060). Flow: build (or --noBuild /
 * --dist <worktree>) -> clear the remote out dir -> rsync dist + probe ->
 * ssh under the golden flock -> pull shots/reveal/<label> -> print the
 * per-step table + verdict.
 *
 * Verdict: POP = a landing step completes >= 80 % of its luma change in the
 * burst frames right after the rebuild (the cells arrived at full strength);
 * RAMP = every landing step stays <= 50 % there (lib/vegReveal.glsl is ramping
 * them in over uRevealS). `--maxDone <f>` exits 1 when popFrac exceeds f.
 *
 * Usage: node tools/reveal_probe.mjs --label fix [--steps 40] [--stepM 0.5]
 *        [--query '&gNear=1'] [--route 'x,z,y,yaw,pitch,tHours'] [--noBuild]
 *        [--dist /tmp/head_wt]       ship that worktree's dist/ instead
 * Output: bench/reveal/<label>/ - s<NN>_f<k>.png, s<NN>_set.png, log.jsonl.
 * Exit: 0 ran, 1 threshold exceeded, 2 = 3060 offline. Chrome is never killed
 * here; only our own remote script is, and the flock serialises the GPU. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH, lockCmd } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'reveal');
const remote = createRemote({ timeout: 1800000, label: 'reveal probe' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --out shots/reveal/${LABEL} --label ${LABEL}` +
  ` --res ${arg('--res', '1280x800')} --seed ${arg('--seed', '7')}` +
  ` --steps ${arg('--steps', '40')} --stepM ${arg('--stepM', '0.5')}` +
  (arg('--route', '') ? ` --route '${arg('--route', '')}'` : '') +
  (arg('--band', '') ? ` --band '${arg('--band', '')}'` : '') +
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : '');

let out = '';
try {
  /* the probe appends log.jsonl; a stale dir would mix two runs into one log */
  remote.run('ssh', [...SSH, HOST, `rm -rf ${REMOTE}/shots/reveal/${LABEL}`]);
  remote.ensureDirs(['dist', `shots/reveal/${LABEL}`]);
  const dist = arg('--dist', '');
  if (dist) remote.shipDistFrom(dist);
  else remote.shipDist();
  remote.shipFiles('reveal_probe.mjs');
  out = remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/reveal_probe.mjs${args}`)]);
} catch (e) {
  remote.killScript('reveal_probe.mjs');
  remote.offline(e);
}
remote.killScript('reveal_probe.mjs');

const localDir = path.join(process.cwd(), 'bench', 'reveal', LABEL);
fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
remote.pull(`shots/reveal/${LABEL}`, localDir);

for (const line of out.trim().split('\n').slice(0, -1)) console.log(line);
const json = JSON.parse(out.trim().split('\n').at(-1));
const log = fs.readFileSync(path.join(localDir, 'log.jsonl'), 'utf8')
  .trim().split('\n').map((l) => JSON.parse(l));
console.log('step  dSettled  rampDone  grass  bush');
for (const s of log) {
  if (s.rampDone === undefined) continue;
  console.log(
    `${String(s.i).padStart(3)}  ${s.dSP.toFixed(2).padStart(7)}  ` +
    `${s.rampDone.toFixed(3).padStart(8)}  ${s.grass}  ${s.bush}`
  );
}
console.log(`${LABEL}: landings=${json.steps} popFrac=${json.popFrac} verdict=${json.verdict}`);
console.log('artifacts ->', localDir);
const maxDone = arg('--maxDone', '');
if (maxDone !== '' && json.popFrac > Number(maxDone)) process.exit(1);
