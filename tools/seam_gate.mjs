/* seam_gate.mjs - local driver for the seam gate (bench/remote/seam_gate.mjs on
 * the 3060). Flow: vite build -> rsync dist + harness + cams -> ssh under the
 * golden flock -> parse the gate's last-line JSON -> pull the artifact dir ->
 * print the table. This side only transports and prints; the measurement (ring
 * distance profile + walk pop scan) lives in the remote file and lib/seam.mjs.
 * Usage: node tools/seam_gate.mjs --label candidate
 *          --query '&gNear=1&gShade=1&gTone=2' [--modes ring,walk,sea,linab]
 *          [--grid 4] [--maxDist 250] [--tol 12] [--walkStep 0.25] [--walkDist 30]
 *          [--walkRes 1280x720] [--walkRoutes 'user2;ref01'] [--noBuild]
 *   Calibrated 11-05 against three arms (docs/*SEAMLESS_GRASS.md): the crossed-
 *   clump-card arm (since removed in the cards merge) FAILED card 29.0/10.0,
 *   far 16.3/8.3, globalStep 4.6/3.1 (user1/ref01); the same build without it and
 *   &gFar=1 (a known cut at 25 m) stay at card<=3.7, far<=10.3, globalStep<=1.4.
 *   Gate on the per-band steps --maxCard (8-12 m) and --maxFar (75-110 m) plus
 *   --maxGlobalStep/--maxBlockSpike; recommended --maxCard 4 --maxFar 7
 *   --maxGlobalStep 2. blockSpike is ~1.0 on every arm (a near pop is a
 *   whole-field recolour, not a localized band), so gate it loose
 *   (--maxBlockSpike 3). --maxRegionStep gates the crest-band luma step of the
 *   walk (regionStepSettled): calibrated 11-06 against the tier-hide positive
 *   control (a mid-walk tier pop scores ~11) vs a clean settled walk (~0.7,
 *   near-field parallax), so --maxRegionStep 3 fails a real pop and passes parallax.
 *   A tool that fails no arm is not done.
 *   sea mode: the seaPop cam looks down until the sea is proven occluded, then
 *   looks up; the row fails if the up view is still hidden (the stuck-sea repro)
 *   or if the down view never proves hidden (an inconclusive cam must not pass).
 * Output: bench/seam/<label>/ - <cam>.png (profile plot), <cam>_plate.png,
 *   <cam>.json, walk_<route>.png (strip), walk_<route>.json, summary.json.
 * Exit code: 0 = ran, 1 = a --max* threshold exceeded, 2 = 3060 offline. Chrome is
 *   never killed here; only our own remote script is, and the flock serialises the
 *   shared GPU. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH, lockCmd, shipRsync } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'seam');
const remote = createRemote({ timeout: 3600000, label: 'seam gate' });
remote.build(argv.includes('--noBuild'));
/** Which cams to run: a subset file in tools/ (shipped under the fixed remote
 * name), so a ring-only sweep does not boot all nine. */
const CAMS = arg('--camsFile', 'seam_cams.json');

const args =
  ` --cams seam_cams.json --out shots/seam/${LABEL} --label ${LABEL}` +
  ` --res ${arg('--res', '1920x1080')} --seed ${arg('--seed', '7')}` +
  ` --grid ${arg('--grid', '4')} --maxDist ${arg('--maxDist', '250')}` +
  ` --tol ${arg('--tol', '12')} --modes ${arg('--modes', 'ring,walk')}` +
  ` --walkStep ${arg('--walkStep', '0.25')} --walkDist ${arg('--walkDist', '30')}` +
  ` --walkRes ${arg('--walkRes', '1280x720')} --walkRoutes '${arg('--walkRoutes', 'user2;ref01')}'` +
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : '') +
  /* positive control + diagnosis: forward only when given, so a normal gate run
   * sends the exact same remote command as before. */
  (arg('--popStep', '') !== '' ? ` --popStep ${arg('--popStep', '')}` : '') +
  (arg('--popTier', '') !== '' ? ` --popTier ${arg('--popTier', '')}` : '') +
  (arg('--keepTop', '') !== '' ? ` --keepTop ${arg('--keepTop', '')}` : '') +
  (arg('--farLo', '') !== '' ? ` --farLo ${arg('--farLo', '')}` : '') +
  (arg('--farHi', '') !== '' ? ` --farHi ${arg('--farHi', '')}` : '') +
  (arg('--farMarch', '') !== '' ? ` --farMarch ${arg('--farMarch', '')}` : '') +
  (arg('--probe', '') !== '' ? ' --probe 1' : '') +
  (arg('--walkFrames', '') !== '' ? ` --walkFrames ${arg('--walkFrames', '')}` : '') +
  (arg('--forceRebuildAt', '') !== '' ? ` --forceRebuildAt ${arg('--forceRebuildAt', '')}` : '') +
  (arg('--linab', '') !== '' ? ` --linab '${arg('--linab', '')}'` : '') +
  (arg('--region', '') !== '' ? ` --region '${arg('--region', '')}'` : '');

let json;
let out = '';
try {
  remote.ensureDirs(['dist', `shots/seam/${LABEL}`]);
  remote.shipDist();
  remote.shipFiles('seam_gate.mjs');
  remote.run('rsync', ['-a', ...shipRsync(), `tools/${CAMS}`,
    `${HOST}:${REMOTE}/seam_cams.json`]);
  out = remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/seam_gate.mjs ${args}`)]);
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.killScript('seam_gate.mjs');
  remote.offline(e);
}
remote.killScript('seam_gate.mjs');

const localDir = path.join(process.cwd(), 'bench', 'seam', LABEL);
fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(localDir), { recursive: true });
remote.pull(`shots/seam/${LABEL}`, localDir);

for (const line of out.trim().split('\n').slice(0, -1)) console.log(line);
const g = {};
const maxCard = arg('--maxCard', '');
const maxFar = arg('--maxFar', '');
const maxSpike = arg('--maxBlockSpike', '');
const maxGlobal = arg('--maxGlobalStep', '');
const maxRegion = arg('--maxRegionStep', '');
const band = (r, k) => Number((r.byBand ?? {})[k] ?? 0);
if (maxCard !== '') g.cardFail = (json.ring ?? []).filter((r) => band(r, 'card') > Number(maxCard)).map((r) => `${r.cam} card ${band(r, 'card')}`);
if (maxFar !== '') g.farFail = (json.ring ?? []).filter((r) => band(r, 'far') > Number(maxFar)).map((r) => `${r.cam} far ${band(r, 'far')}`);
if (maxGlobal !== '') g.globalFail = (json.walk ?? []).filter((w) => w.globalStepMax > Number(maxGlobal)).map((w) => `${w.route} ${w.globalStepMax}`);
if (maxRegion !== '') g.regionFail = (json.walk ?? []).filter((w) => w.regionStepSettled > Number(maxRegion)).map((w) => `${w.route} settled ${w.regionStepSettled}`);
if (maxSpike !== '') g.spikeFail = (json.walk ?? []).filter((w) => w.blockSpikeMax > Number(maxSpike)).map((w) => `${w.route} ${w.blockSpikeMax}`);
if ((json.sea ?? []).length) g.seaFail = (json.sea).filter((s) => !s.ok).map((s) => `${s.cam} down ${s.hiddenDown ? 'hidden' : 'NOT-hidden'} up ${s.hiddenUp ? 'STILL-HIDDEN(FAIL)' : 'visible'}`);
const fails = [...(g.cardFail ?? []), ...(g.farFail ?? []), ...(g.globalFail ?? []), ...(g.regionFail ?? []), ...(g.spikeFail ?? []), ...(g.seaFail ?? [])];
const gated = maxCard !== '' || maxFar !== '' || maxSpike !== '' || maxGlobal !== '' || maxRegion !== '' || (json.sea ?? []).length > 0;
if (gated) {
  console.log(`GATE ${fails.length ? 'FAIL' : 'PASS'} | card<=${maxCard || '-'} far<=${maxFar || '-'} globalStep<=${maxGlobal || '-'} regionStep<=${maxRegion || '-'} blockSpike<=${maxSpike || '-'}`);
  for (const f of fails) console.log('  fail', f);
}
console.log('artifacts ->', localDir);
if (fails.length) process.exit(1);
