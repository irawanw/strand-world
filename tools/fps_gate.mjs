/* fps_gate.mjs — local driver for the honest fps gate (bench/remote/fps_gate.mjs
 * on the 3060). Flow: vite build -> rsync dist + harness -> ssh under the
 * golden flock -> parse the gate's JSON -> write bench/<date>_fps_gate.json.
 * The gate itself (1920x1080, vsync ON, on-foot walking routes + stills,
 * mean >= 40 fps AND main+sea <= 22 ms at every point) lives in the remote
 * file; this side only transports, prints the table, and sets the exit code.
 * Usage: node tools/fps_gate.mjs --task g9gate [--buildOnBox|--distOnBox|--noBuild]
 *        (no --query = the shipped dense sward: gNear 1 / gShade 1 / gTone 2 are
 *         the defaults since the cards merge, so default flags ARE the ship look)
 *        [--query '&gNear=0'] only for an A/B against a flags-off look
 *        [--routeSeconds 8] [--stillSeconds 3] [--cost] [--noBuild]
 *        A run takes under 1 minute (user rule 11-07): see bench/remote/fps_gate.mjs.
 * Exit code: 0 = PASS, 1 = FAIL (a real gate must fail a CI step), 2 = offline.
 * Invariants: query single-quoted for the remote shell; only our script is
 * killed on failure, never Chrome (the box is shared). */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH, lockCmd } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const TASK = arg('--task', 'fpsgate');
const remote = createRemote({ timeout: 3600000, label: 'fps gate' });
/* --buildOnBox: this machine runs no build - its NVMe freezes under heavy local
 * load, so builds, tests and Chrome live on the 3060 only. Ship the tree into
 * the tools/rf.sh worktree, run vite there, and move the result into the bench
 * dir holding the GPU lock, so the gate times the same tree the checks passed -
 * the same two steps `rf.sh build` does, without a local `vite build`. */
const RF = '/home/user/strand-bench-rf';
const BUILD_ON_BOX = argv.includes('--buildOnBox');
/* --distOnBox: neither build nor ship - time whatever dist/ the box already
 * holds. Used for the second arm of a two-arm run, so the arms cannot differ
 * by a rebuild and no build happens on this box. */
const DIST_ON_BOX = argv.includes('--distOnBox');
if (BUILD_ON_BOX) {
  remote.run('ssh', [...SSH, HOST, `mkdir -p ${RF}/assets/dem`]);
  remote.run('rsync', ['-a', 'package.json', 'package-lock.json', 'tsconfig.json',
    'vite.config.ts', 'eslint.config.mjs', 'index.html', `${HOST}:${RF}/`]);
  remote.run('rsync', ['-a', 'src', 'tools', 'docs', 'vendor', 'public', `${HOST}:${RF}/`]);
  remote.run('rsync', ['-a', 'assets/dem/', `${HOST}:${RF}/assets/dem/`]);
  remote.run('ssh', [...SSH, HOST, `cd ${RF} && nice -n 10 npx vite build --logLevel warn ` +
    `--outDir dist_tmp && rm -rf dist && mv dist_tmp dist`]);
  remote.run('ssh', [...SSH, HOST, lockCmd(`rsync -a --delete ${RF}/dist/ ${REMOTE}/dist/`)]);
} else if (!DIST_ON_BOX) {
  remote.build(argv.includes('--noBuild'));
}

const args =
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : '') +
  ` --routeSeconds ${arg('--routeSeconds', '8')} --stillSeconds ${arg('--stillSeconds', '3')}` +
  ` --pointSeconds ${arg('--pointSeconds', '1')}` +
  (argv.includes('--cost') ? '' : ' --noCost') +
  (arg('--costFrames') ? ` --costFrames ${arg('--costFrames')}` : '') +
  (arg('--poses') ? ` --poses '${arg('--poses')}'` : '') +
  (arg('--budgetSeconds') ? ` --budgetSeconds ${arg('--budgetSeconds')}` : '') +
  ` --out fps_gate.json`;

let json;
try {
  remote.ensureDirs(['dist']);
  if (!BUILD_ON_BOX && !DIST_ON_BOX) remote.shipDist();
  remote.shipFiles('fps_gate.mjs');
  const out = remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/fps_gate.mjs ${args}`)]);
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.killScript('fps_gate.mjs');
  remote.offline(e);
}
remote.killScript('fps_gate.mjs');

const date = new Date().toISOString().slice(0, 10);
const jsonPath = path.join(process.cwd(), 'bench', `${date}_${TASK}.json`);
fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2));

const ms = (p) => +((p.main ?? 0) + p.seaMs).toFixed(1);
for (const s of json.stills ?? []) console.log(`still ${s.name.padEnd(12)} fps ${s.fps} main+sea ${ms(s)} ms` +
  (s.grassMs != null ? ` | grass ${s.grassMs} near ${s.nearGrassMs} terr ${s.terrainMs} forb ${s.forbMs} sky ${s.skyMs} ms` : ''));
for (const r of json.routes ?? []) {
  const worst = r.points.reduce((a, p) => (p.fps < a.fps ? p : a), r.points[0]);
  console.log(`route ${r.name.padEnd(12)} walked ${Math.hypot(r.to[0] - r.from[0], r.to[2] - r.from[2]).toFixed(0)} m` +
    ` | mean ${ (1000 * r.points.reduce((a, p) => a + p.n, 0) / r.points.reduce((a, p) => a + (1000 * p.n) / p.fps, 0)).toFixed(1)}` +
    ` fps | worst ${worst.fps} @${worst.t}s main+sea ${ms(worst)}` +
    (r.walkCost ? `\n  walking split: grass ${r.walkCost.grass} near ${r.walkCost.nearGrass}` +
      ` terrain ${r.walkCost.terrain} forb ${r.walkCost.forb} sky ${r.walkCost.sky}` +
      ` | main ${r.walkCost.main}` : ''));
}
const g = json.gate ?? {};
console.log(`GATE ${g.pass ? 'PASS' : 'FAIL'} | time-weighted mean ${g.meanFps} fps` +
  ` (${g.frames} frames / ${g.elapsedS} s) | per-point fps worst ${g.worstFps} max ${g.maxFps}` +
  ` | frame ms worst ${g.maxMs} p99(worst win) ${g.p99MsWorst} p95(worst win) ${g.p95MsWorst}` +
  ` | worst main+sea ${g.worstMainSea} ms | ${g.rule}`);
for (const f of g.fails ?? []) console.log('  fail', f);
console.log('wrote', jsonPath);
if (!g.pass) process.exit(1);
