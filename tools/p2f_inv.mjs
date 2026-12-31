/* p2f_inv.mjs - TEMP P2f driver: ship the local dist to a private dir on the 3060
 * and run bench/remote/scene_dump.mjs there, printing the JSON to stdout.
 * Run as: STRAND_BENCH_MAX_S=220 node tools/p2f_inv.mjs --query '&tree3d=1' \
 *         --out bench/arch/p2f_inv_b.json   (boot+settle exceeds the 60 s default;
 * this long run is the one the planner's 21:21 brief named) */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { HOST, SSH, lockCmd, shipRsync } from './lib/remote.mjs';
const DIR = '~/strand-bench/p2f';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const QUERY = arg('query', ''), OUT = arg('out', ''), SETTLE = arg('settle', '12000');
const run = (cmd, opt = {}) => execFileSync('ssh', [...SSH, HOST, cmd], { encoding: 'utf8', maxBuffer: 1 << 26, ...opt });
run(`mkdir -p ${DIR}/dist ${DIR}/lib`);
execFileSync('rsync', ['-a', '-c', '--delete', ...shipRsync(), 'dist/', `${HOST}:${DIR}/dist/`]);
for (const f of ['bench/remote/scene_dump.mjs', 'bench/remote/chrome-flags.mjs', 'bench/remote/lib/serveAndBoot.mjs'])
  execFileSync('rsync', ['-a', ...shipRsync(), f, `${HOST}:${DIR}/${f.replace('bench/remote/', '')}`]);
const out = run(`cd ${DIR} && ${lockCmd(`node scene_dump.mjs --query '${QUERY}' --settle ${SETTLE}`)}`);
const json = out.trim().split('\n').at(-1);
if (OUT) fs.writeFileSync(OUT, json);
console.log(`${JSON.parse(json).length} drawables -> ${OUT || 'stdout'}`);
