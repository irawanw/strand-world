/* hab_probe.mjs - ship dist and run the rock-skirt probe on the 3060 (R2d,
 * planner 02:35): one boot, one JSON object on stdout, nothing written.
 * Usage: node tools/hab_probe.mjs [--cam x,z,y,yaw,pitch,hour] [--query '&habitatLab=1'] */
import { execFileSync } from 'node:child_process';
import { HOST, REMOTE, SSH, lockCmd, shipRsync } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const CAM = arg('cam', '-1828.6,-4033.5,22,0,-0.3,8.40');
const QUERY = arg('query', '');

const run = (cmd) => execFileSync('ssh', [...SSH, HOST, cmd], { encoding: 'utf8', maxBuffer: 1 << 26 });
execFileSync('ssh', [...SSH, HOST, `mkdir -p ${REMOTE}/dist && cd ${REMOTE} && { [ -e node_modules ] || ln -s ~/strand-bench/node_modules node_modules; }`]);
/* NOT a dist ship: `tools/rf.sh build` already staged the fresh build into
 * ~/strand-bench/dist on the box, and this box's local dist/ is whatever the last
 * LOCAL vite run left there (hours old - the trap that made a whole round of
 * plates look unchanged). */
for (const f of ['bench/remote/skirtProbe.mjs', 'bench/remote/chrome-flags.mjs'])
  execFileSync('rsync', ['-a', ...shipRsync(), f, `${HOST}:${REMOTE}/${f.split('/').pop()}`]);
console.log(run(`cd ${REMOTE} && ${lockCmd(`node skirtProbe.mjs --cam '${CAM}' --query '${QUERY}'`)}`));
