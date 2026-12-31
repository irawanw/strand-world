/* golden.mjs - golden-image gate: render the gate cams on the 3060 and diff them.
 *
 * Purpose: prove a refactor changed no pixels, and give any visual change a
 *   number. ONE Chrome launch renders every cam (bench/remote/golden.mjs), so a
 *   5-cam check costs one boot, not five.
 * Usage:
 *   node tools/golden.mjs --label baseline            # shoot, keep as reference
 *   node tools/golden.mjs --label r1 --against baseline   # shoot + diff
 *   node tools/golden.mjs --diff r1 --against baseline    # diff only, no shoot
 *   options: --cams tools/golden_cams.json  --noBuild  --noRetry  --query '&blades=0'
 * A failing cam is re-shot once on the same build: the 3060 is shared, and a
 *   busy GPU at boot can (rarely) change what streamed in. Pass twice = flaky.
 *   options: --cams tools/golden_cams.json  --buildOnBox|--noBuild  --noRetry  --query '&blades=0'
 *   changed-pixel share (any channel differs by > --tol, default 2 of 255),
 *   max channel delta, mean abs delta. Exit 1 if any cam exceeds --maxShare
 *   (default 0.001 = 0.1 % of pixels).
 * Why a tolerance at all: the GPU's float order can flip a channel by 1 LSB
 *   between two shader sources that are mathematically identical (function
 *   extraction reorders nothing, but the driver's optimiser is free to). A
 *   real change moves many pixels by much more than 2.
 * Which plate is the LIVE reference: the labels ending in "off" (g12nhoff, g14off,
 *   g16off) were shot with &nh=0 - the near head switched off - and the 3D near
 *   daisy became the default after they were taken. Diffing today's default build
 *   against one of them reports the shipped daisy, not a regression: the delta is
 *   exactly the cams whose counters carry heads (user_g5 0.186 % max 202, heads
 *   0 -> 61; user_worm2 0.196 % max 77, heads 0 -> 54), while high, worm and
 *   terrain, which draw no heads in either era, are byte-identical (max 0-2).
 *   bench/golden/dep8/user_g5.png IS a default-build plate: HEAD measures 0.000 %
 *   (max 2) against it. So read golden.json's forbHeads/forbSpecies before
 *   believing a diff - the counters say which era the reference belongs to.
 *   --against diffs every cam the reference holds and re-shoots the ones the new
 *   label lacks, which is four boots and over the one-minute limit; point --cams
 *   at the reference's own cam list, or pass --noRetry.
 * NOT golden-safe: veg_grove (tools/golden_cams_grove.json). Its scatter cells
 *   arrive asynchronously and the capture does not wait for them, so the SAME
 *   build repeated differs 11 % there (measured 11-04, r7 vs r7b). veg_grove_far
 *   is stable (0.0001 % repeated) and covers the same materials at distance.
 *   user_worm2 (dropped from the gate list 11-05): its far-horizon corner
 *   (y<120, x>1270) differs 0.5 % (max 44) between ANY two boots, including a
 *   build vs its own plate (b18c118 vs g7coff, retried; grass blade counts and
 *   candidates byte-equal, so it is far-LOD/stream state at the freeze, not
 *   grass). worm covers the same materials and is stable (0.000 %).
 * Parallel worktrees: set STRAND_GOLDEN_REMOTE to a dir of your own; renders
 *   queue on a flock on the 3060.
 * Rules: Chrome only on the 3060 (gpu-box.local); never pkill chrome there. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { lockCmd, shipRsync } from './lib/remote.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'user@gpu-box.local';
const REMOTE = process.env.STRAND_GOLDEN_REMOTE ?? '~/strand-bench-rf';
const SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8'];
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const LABEL = arg('label', '');
const DIFF_ONLY = arg('diff', '');
const AGAINST = arg('against', '');
const CAMS = arg('cams', 'tools/golden_cams_quick.json'); // one near cam (28 s), so a run stays under 1 minute with its boot; the 5-cam list needs STRAND_BENCH_MAX_S
const QUERY = arg('query', '');
const TOL = Number(arg('tol', '2'));
const MAX_SHARE = Number(arg('maxShare', '0.001'));
/* Documented region masks. user_worm2's far-horizon/stream corner (the top-right
 * band, y<146 x>=1194 at 1920x810) is the one region of the gate that is NOT
 * repeatable across boots of the SAME build: two back-to-back boots of HEAD
 * (bench/golden/g7w2_a vs g7w2_b) differ on 0.10 % of pixels there while the
 * rest of the frame is bit-identical, and the g7coff plate differs from any
 * later boot the same way - the corner is the far-horizon terrain past the
 * tile-settle radius, whose LOD/stream state the settle predicate cannot pin.
 * The band is excluded from the diff; the rest of the frame gates at full
 * tolerance. Verified: with this mask, worm2 boots differ 0.000 % and HEAD vs
 * g7coff differs 0.000002 % (3 px at the mask edge). */
const MASKS = { user_worm2: { y0: 0, y1: 146, x0: 1194 } };
const goldenDir = (label) => path.join(ROOT, 'bench/golden', label);
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 1_800_000 });
/* --buildOnBox: this machine runs no build - its NVMe freezes under heavy local
 * load, so builds, tests and Chrome live on the 3060 only. Ship the tree into
 * the rf worktree, run vite THERE, and - for a parallel worktree whose
 * STRAND_GOLDEN_REMOTE is somewhere else - move the result into the runner dir
 * under the golden flock. The same two steps `tools/rf.sh build` does, in one
 * call, so a gate never needs a local `vite build`. */
const RF = '~/strand-bench-rf';
const BUILD_ON_BOX = argv.includes('--buildOnBox');
function buildOnBox() {
  run('ssh', [...SSH, HOST, `mkdir -p ${RF}/assets/dem && cd ${RF} && ` +
    `{ [ -e node_modules ] || ln -s ~/strand-bench/node_modules node_modules; }`]);
  run('rsync', ['-a', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
    'eslint.config.mjs', 'index.html', `${HOST}:${RF}/`]);
  run('rsync', ['-a', 'src', 'tools', 'docs', 'vendor', 'public', `${HOST}:${RF}/`]);
  run('rsync', ['-a', 'assets/dem/', `${HOST}:${RF}/assets/dem/`]);
  run('ssh', [...SSH, HOST, `cd ${RF} && nice -n 10 npx vite build --logLevel warn ` +
    `--outDir dist_tmp && rm -rf dist && mv dist_tmp dist`]);
  if (REMOTE !== RF)
    run('ssh', [...SSH, HOST, lockCmd(`rsync -a --delete ${RF}/dist/ ${REMOTE}/dist/`)]);
}
/** Build, ship dist + the remote script, render every cam in `camsFile`, fetch
 * the PNGs into bench/golden/<label>/.
 * `--buildOnBox` (the default way to gate: no local build) builds in the rf
 * worktree on the GPU box; `--remoteDist` skips the dist ship entirely because
 * Trap (found 11-09 03:34): two golden.mjs runs must NEVER overlap. The cams.json
 * rsync at shipCams() happens OUTSIDE the run flock, so a second run's ship makes the
 * first render the WRONG cams and still report ok - a p1-cam run came back as high.png.
 * the build was already staged there by `tools/rf.sh build`. `--noBuild` stages
 * what `rf.sh build` left in its worktree (R2d: it used to ship this box's own
 * dist/, which nothing had built in hours, and every plate came off a stale
 * build); `--localDist` restores that. */
function shoot(label, camsFile = CAMS, noBuild = argv.includes('--noBuild')) {
  const onBox = BUILD_ON_BOX && !noBuild;
  const remoteOut = `shots/golden/${label}`;
  run('ssh', [...SSH, HOST, `mkdir -p ${REMOTE}/dist && cd ${REMOTE} && ` +
    `{ [ -e node_modules ] || ln -s ~/strand-bench/node_modules node_modules; } && rm -rf ${remoteOut}`]);
  if (onBox) buildOnBox();
  if (argv.includes('--localDist')) {
    run('rsync', ['-a', '--delete', ...shipRsync(), 'dist/', `${HOST}:${REMOTE}/dist/`]);
  } else if (!onBox && !argv.includes('--remoteDist')) {
    /* R2d (planner 02:35): `--noBuild` used to ship THIS BOX's dist/, and nothing
     * on this box has built a dist since the afternoon - `tools/rf.sh build`
     * builds into ~/strand-bench-rf/dist on the GPU box and stops there. So every
     * `--noBuild` plate of the last rounds rendered the SAME stale build, which is
     * why a whole round of edits looked like it changed no pixels. The default now
     * stages what rf.sh actually built (under the same flock the render holds);
     * `--localDist` is the old behaviour, `--remoteDist` renders whatever is
     * already staged and ships nothing. */
    run('ssh', [...SSH, HOST, lockCmd(`rsync -a --delete ${RF}/dist/ ${REMOTE}/dist/`)]);
  }
  for (const f of ['bench/remote/golden.mjs', 'bench/remote/chrome-flags.mjs']) {
    run('rsync', ['-a', ...shipRsync(), f, `${HOST}:${REMOTE}/${path.basename(f)}`]);
  }
  /* `--checksum`, not the default size+mtime check: two single-cam files written
   * in the same second are the same length (the cam string is fixed-width), so
   * rsync silently keeps the PREVIOUS cams.json and the run renders last
   * label's camera and reports its stats. Seen 11-08: an m2 shot came back with
   * m1's numbers, byte for byte. */
  run('rsync', ['-a', '--checksum', ...shipRsync(), camsFile, `${HOST}:${REMOTE}/cams.json`]);
  const q = QUERY ? ` --query '${QUERY}'` : '';
  /* CHECKER 0.4: `--base <url>` (with --noBuild --remoteDist) renders the DEPLOYED
   * preview instead of a staged dist, so the program row is about the artifact the
   * user loads. Pass it through verbatim; the remote runner skips its own server. */
  const base = arg('base', '');
  const bq = base ? ` --base ${base}` : '';
  const res = arg('res', ''); // `--res 1024x1024`: a SQUARE plate (CP3.3's atlas view)
  const rq = res ? ` --res ${res}` : ''; // the default 1920x810 canvas would stretch it
  /* GOLDEN_CONSOLE=1 mirrors the PAGE's console (info and warnings too) into the
   * runner's stderr: boot-time prints - `[bladeStrip] baked in N ms`, a budget
   * warning - are otherwise invisible, and they are the only proof a boot bake
   * stayed inside its budget. Errors are always collected, armed or not. */
  const cenv = process.env.GOLDEN_CONSOLE ? 'GOLDEN_CONSOLE=1 ' : '';
  let out;
  try {
    // The same GPU lock the bench probes take (lib/remote.mjs): two worktrees
    // may gate at once, and no ship may land while a run is rendering.
    out = run('ssh', [...SSH, HOST, lockCmd(
      `cd ${REMOTE} && ${cenv}node golden.mjs --cams cams.json --out ${remoteOut}${q}${bq}${rq}`)]);
  } catch (e) {
    try { run('ssh', [...SSH, HOST, `pkill -f 'strand-bench-rf/golden.mjs' || true`]); } catch { /* box down */ }
    /* A non-zero remote exit is normally the LINK guard: name the dead program
     * instead of dumping an execSync stack (docs/TUNING.md TOOL TRAP 3). */
    const msg = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    const fail = msg.split('\n').find((l) => l.startsWith('GOLDEN FAIL'));
    if (fail) {
      for (const l of msg.split('\n')) {
        const m = /LINK FAILED [^"]{0,160}/.exec(l);
        if (m) console.log(m[0]);
      }
      console.log(fail);
      process.exit(1);
    }
    throw e;
  }
  fs.mkdirSync(goldenDir(label), { recursive: true });
  run('rsync', ['-a', `${HOST}:${REMOTE}/${remoteOut}/`, `${goldenDir(label)}/`]);
  const summary = JSON.parse(out.trim().split('\n').at(-1));
  if (summary.consoleErrors.length) console.log('console errors:', summary.consoleErrors);
  return summary;
}

/** Per-pixel comparison of two same-size PNGs. `mask` (if given) names a
 * rectangular region EXCLUDED from the changed-pixel count (see MASKS). */
function diffPng(fileA, fileB, mask) {
  const a = PNG.sync.read(fs.readFileSync(fileA));
  const b = PNG.sync.read(fs.readFileSync(fileB));
  if (a.width !== b.width || a.height !== b.height) return { error: 'size differs' };
  let changed = 0;
  let maxD = 0;
  let sum = 0;
  let n = 0;
  for (let y = 0, i = 0; y < a.height; y++) {
    const masked = !!mask && y >= mask.y0 && y < mask.y1;
    for (let x = 0; x < a.width; x++, i += 4) {
      let px = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(a.data[i + c] - b.data[i + c]);
        px = Math.max(px, d);
        sum += d;
      }
      maxD = Math.max(maxD, px);
      if (masked && x >= mask.x0) continue;
      n++;
      if (px > TOL) changed++;
    }
  }
  return { share: changed / n, max: maxD, mean: sum / (a.width * a.height * 3) };
}

/** Compare every baseline PNG; returns the names of the cams that fail. */
function compare(label, against) {
  const names = fs.readdirSync(goldenDir(against)).filter((f) => f.endsWith('.png'));
  const failed = [];
  console.log(`cam              changed%   max  mean   (${label} vs ${against}, tol ${TOL})`);
  for (const f of names) {
    const cand = path.join(goldenDir(label), f);
    const name = f.replace('.png', '');
    if (!fs.existsSync(cand)) { console.log(`${name.padEnd(16)} MISSING`); failed.push(name); continue; }
    const d = diffPng(path.join(goldenDir(against), f), cand, MASKS[name]);
    if (d.error) { console.log(`${name.padEnd(16)} ${d.error}`); failed.push(name); continue; }
    const bad = d.share > MAX_SHARE;
    if (bad) failed.push(name);
    console.log(`${f.replace('.png', '').padEnd(16)} ${(d.share * 100).toFixed(3).padStart(8)} ` +
      `${String(d.max).padStart(5)} ${d.mean.toFixed(3).padStart(6)}  ${bad ? 'FAIL' : 'ok'}`);
  }
  return failed;
}

/** Re-shoot the failing cams once on the SAME build. A cam that then passes was
 * a flake of the shared 3060 (reported); one that fails twice is a real change. */
function retryFailed(label, against, failed) {
  const all = JSON.parse(fs.readFileSync(path.join(ROOT, CAMS), 'utf8'));
  const subset = all.filter((c) => failed.includes(c.name));
  const tmp = path.join(goldenDir(label), 'retry_cams.json');
  fs.writeFileSync(tmp, JSON.stringify(subset));
  console.log(`retrying ${failed.join(', ')} once on the same build`);
  shoot(label, tmp, true);
  const still = compare(label, against);
  for (const n of failed) if (!still.includes(n)) console.log(`${n}: FLAKY (passed on retry)`);
  return still;
}

const label = DIFF_ONLY || LABEL;
if (!label) throw new Error('need --label <name> or --diff <name>');
if (!DIFF_ONLY) {
  fs.rmSync(goldenDir(label), { recursive: true, force: true });
  const s = shoot(label);
  for (const c of s.cams) console.log(`${c.name}: ${c.errors.join(',') || 'ok'}`);
}
if (AGAINST) {
  let failed = compare(label, AGAINST);
  if (failed.length && !DIFF_ONLY && !argv.includes('--noRetry')) failed = retryFailed(label, AGAINST, failed);
  process.exit(failed.length ? 1 : 0);
}
