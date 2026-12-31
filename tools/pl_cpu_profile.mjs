/* pl_cpu_profile.mjs — local side of the flight CPU profile.
 * Purpose: answer "what eats the CPU per frame" on the real GPU: ship the build
 * and bench/remote/cpu_profile.mjs, run the same flight route the bench uses,
 * forward the remote report, and save the JSON summary to bench/<date>_<tag>.json.
 * Inputs: `--poses`, `--res`, `--quality`, `--seed`, `--seconds`, `--query`,
 * `--tag`, `--no-build`.
 * Invariants: ONE run per invocation (the box is shared); remote Chrome is killed
 * even on failure; an ssh failure exits 2 with no retry.
 * How to change safely: transport lives in tools/lib/remote.mjs; the JSON shape is
 * the one bench/remote/cpu_profile.mjs prints and this file only stores. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, ROOT } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const POSES = flag(argv, '--poses', 'veg_grove,walk_path');
const RES = flag(argv, '--res', '1920x1080');
const QUALITY = flag(argv, '--quality', 'high');
const SEED = flag(argv, '--seed', '7');
const SECONDS = flag(argv, '--seconds', '5');
const QUERY = flag(argv, '--query', '');
const TAG = flag(argv, '--tag', 'cpu');

const remote = createRemote({ timeout: 900000, label: 'profile' });
remote.build(argv.includes('--no-build'));

let text;
try {
  remote.ensureDirs(['dist']);
  remote.shipDist();
  remote.shipFiles('cpu_profile.mjs');
  text = remote.runScript(
    'cpu_profile.mjs',
    `--res ${RES} --quality ${QUALITY} --seed ${SEED} --poses ${POSES} --seconds ${SECONDS}` +
      (QUERY ? ` --query '${QUERY}'` : '')
  );
} catch (e) {
  remote.killScript('cpu_profile.mjs');
  remote.offline(e);
}
remote.killScript('cpu_profile.mjs');

process.stdout.write(text);
const jsonLine = text.trim().split('\n').at(-1);
try {
  const json = JSON.parse(jsonLine);
  const date = new Date().toISOString().slice(0, 10);
  const jsonPath = path.join(ROOT, 'bench', `${date}_${TAG}.json`);
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2));
  console.log('wrote', jsonPath);
} catch {
  console.error('no JSON line in the remote output');
}
