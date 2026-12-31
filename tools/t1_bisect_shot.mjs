/* t1_bisect_shot.mjs — THROWAWAY T1 bisect harness (delete when T1 ships).
 * Purpose: render ONE pose from a PAST commit. Chrome runs only on the 3060, so
 * this builds the commit in a git worktree (node_modules + public symlinked —
 * the pack/dem/models are gitignored build inputs), ships that dist, runs
 * bench/remote/gl_repro.mjs, and pulls the plate back to bench/shots/.
 * Inputs: `--sha` (required), `--pose`, `--task`, `--angle`, `--res`, `--seconds`.
 * Outputs: bench/shots/<date>_<task>/ and bench/<date>_<task>.json.
 * Invariants: one run; only our probe is killed on failure.
 * How to change safely: transport lives in tools/lib/remote.mjs; the worktree
 * build is the only part that differs from gl_repro_remote.mjs. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, ROOT } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const SHA = flag(argv, '--sha', '');
const POSE = flag(argv, '--pose', 'walk_path');
const TASK = flag(argv, '--task', 't1_bisect');
const ANGLE = flag(argv, '--angle', 'gl-egl');
const RES = flag(argv, '--res', '1920x1080');
const SECONDS = flag(argv, '--seconds', '10');
if (!SHA) throw new Error('--sha required');

const remote = createRemote({ timeout: 900000, label: 'probe' });
const short = SHA.slice(0, 7);
const wt = `/tmp/t1_${short}`;
if (!fs.existsSync(wt)) remote.run('git', ['worktree', 'add', '--detach', wt, SHA]);
for (const link of ['node_modules', 'public']) {
  const dst = path.join(wt, link);
  if (!fs.existsSync(dst)) fs.symlinkSync(path.join(ROOT, link), dst);
}
console.log(`building ${short} ...`);
remote.run('npx', ['vite', 'build', '--logLevel', 'warn'], { cwd: wt });

const { date, dir: outDir, remote: remoteOut } = remote.outDir(TASK);
let out;
try {
  remote.ensureDirs(['dist', 'shots']);
  remote.shipDistFrom(wt);
  remote.shipFiles('gl_repro.mjs');
  out = remote.runGlRepro(
    `--angle ${ANGLE} --res ${RES} --pose ${POSE} ` +
      `--pan 0 --seconds ${SECONDS} --frames 1 --seed 7 --quality high --out ${remoteOut}`,
    { remoteOut, localDir: path.join(ROOT, 'bench', 'shots') }
  );
} catch (e) {
  remote.offline(e);
}
const localDir = path.join(ROOT, 'bench', 'shots', outDir);
fs.writeFileSync(path.join(ROOT, 'bench', `${date}_${TASK}.json`), JSON.stringify(out, null, 2));
const cap = out.captures[0];
console.log('wrote', localDir, 'sha', short, 'mat', JSON.stringify(cap?.mat), 'tiles', JSON.stringify(cap?.tiles));
