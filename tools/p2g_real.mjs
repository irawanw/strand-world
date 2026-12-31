/* p2g_real.mjs - local driver for the P2g REAL-INPUT fly recording
 * (bench/remote/p2g_real.mjs on the 3060, planner 04:40 step 1b).
 * Flow: build (or --noBuild) -> clear remote out -> rsync dist + probe ->
 * ssh under the golden flock -> pull ONLY the small artifacts: the contact
 * sheet jpg, rows json, crossdiff json (RP1 RULE: raw frames stay on the box).
 * Usage: node tools/p2g_real.mjs --boot B [--diff] [--noBuild] [--secs 3]
 *        [--crop x,y,w,h] [--sheetFrom N] [--cam ...]
 * Output: bench/p2g/real_<boot>/. Exit 2 = 3060 offline. */
import fs from 'node:fs';
import path from 'node:path';

process.env.STRAND_BENCH_MAX_S ??= '600';
const { createRemote, flag } = await import('./lib/remote.mjs');
const { shipRunPull } = await import('./lib/shipRun.mjs');


const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const BOOT = arg('--boot', 'B');
const OUTD = `p2g_real_${BOOT}`;
const localDir = `/var/tmp/strand/p2g_real_local/real_${BOOT}`; // RP1: no raw copies under bench/p2g

const remote = createRemote({ timeout: 900000, label: 'p2g real' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --boot ${BOOT} --secs ${arg('--secs', '3')}` +
  ` --sheetFrom ${arg('--sheetFrom', '12')}` +
  (arg('--crop', '') ? ` --crop ${arg('--crop', '')}` : '') +
  (arg('--cam', '') ? ` --cam '${arg('--cam', '')}'` : '');

fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
shipRunPull(remote, {
  script: 'p2g_real.mjs', args, outRel: OUTD, localDir, dist: arg('--dist', '')
});
