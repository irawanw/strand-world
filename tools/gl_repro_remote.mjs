/* gl_repro_remote.mjs — local side of the desktop-repro probe (Chrome runs ONLY
 * on the 3060 box; never pkill chrome there).
 * Purpose: ship the build and bench/remote/gl_repro.mjs, run one pose at the
 * user's desktop renderer/resolution, and pull the PNGs plus repro.json back into
 * bench/shots/<date>_<task>/.
 * Inputs: `--task`, `--angle`, `--res`, `--pose`, `--pan`, `--seconds`,
 * `--frames`, `--warmup`, `--query`, `--cam`, `--probe`, `--setpose`, `--project`,
 * `--hold`, `--vispatch`, `--seed`, `--quality`, `--scan`, `--noBuild`.
 * Invariants: one run per invocation; only our probe is killed on failure; the
 * result directory is copied as a directory (this box's scp rejects a trailing
 * `/.`).
 * How to change safely: transport lives in tools/lib/remote.mjs. The argument
 * string mirrors bench/remote/gl_repro.mjs's flag names; keep the two in step. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, ROOT } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const TASK = flag(argv, '--task', 'gl_repro');
const ANGLE = flag(argv, '--angle', 'gl-egl');
const RES = flag(argv, '--res', '2560x1080');
const POSE = flag(argv, '--pose', 'hill_ocean');
const PAN = flag(argv, '--pan', '4');
const SECONDS = flag(argv, '--seconds', '12');
const FRAMES = flag(argv, '--frames', '6');
const WARMUP = flag(argv, '--warmup', '90');
const QUERY = flag(argv, '--query', '');
const CAM = flag(argv, '--cam', '');
const SEED = flag(argv, '--seed', '7');
const QUALITY = flag(argv, '--quality', 'high');
const PROBE = flag(argv, '--probe', '');
const SETPOSE = flag(argv, '--setpose', '');
const PROJECT = flag(argv, '--project', '');
const HOLD = flag(argv, '--hold', '0');
const VISPATCH = flag(argv, '--vispatch', '');
const SCAN = argv.includes('--scan');

const remote = createRemote({ timeout: 900000, label: 'probe' });
remote.build(argv.includes('--noBuild'));

const { date, dir: outDir, remote: remoteOut } = remote.outDir(TASK);
let out;
try {
  remote.ensureDirs(['dist', 'shots']);
  remote.shipDist();
  remote.shipFiles('gl_repro.mjs');
  out = remote.runGlRepro(
    `--angle ${ANGLE} --res ${RES} --pose ${POSE} ` +
      `--pan ${PAN} --seconds ${SECONDS} --frames ${FRAMES} --seed ${SEED} ` +
      `--quality ${QUALITY} --out ${remoteOut} --warmup ${WARMUP}` +
      (QUERY ? ` --query '${QUERY}'` : '') +
      (CAM ? ` --cam '${CAM}'` : '') +
      (PROBE ? ` --probe '${PROBE}'` : '') +
      (SETPOSE ? ` --setpose '${SETPOSE.replace(/'/g, '')}'` : '') +
      (PROJECT ? ` --project '${PROJECT}'` : '') +
      ` --hold ${HOLD}` +
      (VISPATCH ? ` --vispatch '${VISPATCH}'` : '') +
      (SCAN ? ' --scan' : ''),
    { remoteOut, localDir: path.join(ROOT, 'bench', 'shots') }
  );
} catch (e) {
  remote.offline(e);
}
const localDir = path.join(ROOT, 'bench', 'shots', outDir);
fs.writeFileSync(path.join(ROOT, 'bench', `${date}_${TASK}.json`), JSON.stringify(out, null, 2));
console.log('wrote', localDir, 'captures', out.captures.length, 'renderer', out.adapter?.unmaskedRenderer);
console.log(JSON.stringify({ fps: out.frames, adapter: out.adapter, errors: out.consoleErrors }));
if (out.seaProbes?.length) console.log(JSON.stringify(out.seaProbes));
if (out.tileScan) {
  const bad = out.tileScan.filter((r) => r.mismatch || r.shared > 1 || r.rimZwDeg >= 40);
  console.log(`tileScan ${out.tileScan.length} tiles, ${bad.length} flagged:`, JSON.stringify(bad));
}
