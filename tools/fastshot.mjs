/* fastshot.mjs (driver) — fast plates: ship dist/ once, shoot many cams in one warm boot.
 * Purpose: the ~5-15 s screenshot loop. Pairs with bench/remote/fastshot.mjs (read its
 * header for the why: local dist on a fixed port, persistent Chrome profile, ready signal,
 * teleport between cams).
 * Usage: node tools/fastshot.mjs <outName> [--cams 'a=coast_forest;b=x,z,y,yaw,pitch,h']
 *          [--query 'seed=7'] [--base /x10pre/] [--build] [--noship] [--url https://...]
 *          [--boot] [--profile] [--grep '<console regex>'] [--loaderMs 45000]
 *   --build  runs `STRAND_X10SEA=1 nice -n 10 npx vite build --base=<base>` first
 *   --noship skips the dist rsync (the box already has this build)
 * Outputs: shots/fast/<outName>/<cam>.png locally; prints the remote JSON row + wall time.
 * Invariants: no local browser (AGENTS.md); ship and run both hold ~/strand-golden.lock;
 *   the run is capped by BENCH_MAX_S (lockCmd); only our own script is ever killed.
 * How to change safely: transport only; capture behaviour lives in bench/remote. */
import { execFileSync } from 'node:child_process';
import { createRemote, flag, hasFlag, HOST, REMOTE, SSH, shipRsync } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const name = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'fast';
const base = flag(argv, 'base', '/x10pre/');
const cams = flag(argv, 'cams', 'start=coast_forest');
const query = flag(argv, 'query', 'seed=7');
const url = flag(argv, 'url', '');
const t0 = Date.now();
const lap = () => ((Date.now() - t0) / 1000).toFixed(1);
const remote = createRemote({ timeout: 240000, label: 'fastshot' });
try {
  if (hasFlag(argv, 'build')) {
    execFileSync('nice', ['-n', '10', 'npx', 'vite', 'build', '--logLevel', 'error', `--base=${base}`],
      { stdio: 'inherit', env: { ...process.env, STRAND_X10SEA: '1' } });
    console.error(`[fastshot] build ${lap()} s`);
  }
  remote.ensureDirs(['dist-fast', 'profile-fastshot', `shots/fast/${name}`]);
  if (!url && !hasFlag(argv, 'noship')) {
    remote.run('rsync', ['-a', '--delete', ...shipRsync(), 'dist/', `${HOST}:${REMOTE}/dist-fast/`]);
    // index.html can keep its size across builds (equal-length hashes): force it by checksum
    remote.run('rsync', ['-a', '-c', ...shipRsync(), 'dist/index.html', `${HOST}:${REMOTE}/dist-fast/index.html`]);
    console.error(`[fastshot] ship ${lap()} s`);
  }
  remote.shipFiles('fastshot.mjs');
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const opt = (k) => flag(argv, k, '');
  const args = [`--out shots/fast/${name}`, `--cams ${q(cams)}`, `--query ${q(query)}`, `--base ${q(base)}`,
    ...(url ? [`--url ${q(url)}`] : []),
    ...(hasFlag(argv, 'boot') ? ['--boot'] : []),
    ...(hasFlag(argv, 'profile') ? ['--profile'] : []),
    ...(hasFlag(argv, 'census') ? ['--census'] : []),
    ...(hasFlag(argv, 'gpu') ? ['--gpu'] : []),
    ...(hasFlag(argv, 'wbCount') ? ['--wbCount'] : []),
    ...(opt('evalJs') ? [`--evalJs ${q(opt('evalJs'))}`] : []),
    ...(opt('w') ? [`--w ${opt('w')} --h ${opt('h')}`] : []),
    ...(hasFlag(argv, 'passDump') ? ['--passDump'] : []),
    ...(opt('loaderMs') ? [`--loaderMs ${opt('loaderMs')}`] : []),
    // ready-wait budget: a late probe (e.g. after the ground fill streams) needs both
    ...(opt('maxReadyMs') ? [`--maxReadyMs ${opt('maxReadyMs')}`] : []),
    ...(opt('stable') ? [`--stable ${opt('stable')}`] : []),
    ...(opt('fpsMs') ? [`--fpsMs ${opt('fpsMs')}`] : []),
    ...(opt('frameProf') ? [`--frameProf ${opt('frameProf')}`] : []),
    ...(opt('grep') ? [`--grep ${q(opt('grep'))}`] : []),
    ...(opt('page') ? [`--page ${q(opt('page'))}`] : [])].join(' '); // PT.1: lab entry from the same dist (e.g. ptlab.html)
  const out = remote.runScript('fastshot.mjs', args, { cwd: true });
  const diag = (l) => l.startsWith('BOOT ') || l.startsWith('PROF ');
  for (const l of out.trim().split('\n').filter(diag)) console.error(l);
  console.log(out.trim().split('\n').at(-1));
  remote.killScript('fastshot.mjs');
  execFileSync('mkdir', ['-p', `shots/fast/${name}`]);
  execFileSync('scp', ['-q', ...SSH, `${HOST}:${REMOTE}/shots/fast/${name}/*.png`, `shots/fast/${name}/`]);
  try { execFileSync('scp', ['-q', ...SSH, `${HOST}:${REMOTE}/shots/fast/${name}/*.cpuprofile`, `shots/fast/${name}/`]); } catch { /* none */ }
  try { execFileSync('scp', ['-q', ...SSH, `${HOST}:${REMOTE}/shots/fast/${name}/eval_*.txt`, `shots/fast/${name}/`]); } catch { /* none */ }
  console.error(`[fastshot] total ${lap()} s -> shots/fast/${name}/`);
} catch (e) {
  remote.offline(e);
}
